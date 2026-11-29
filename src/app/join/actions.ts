"use server";

import { revalidatePath } from "next/cache";
import { errorState, prismaErrorMessage, successState, type ActionState } from "@/lib/action-result";
import { sendNewApplicationNotice } from "@/lib/application-email";
import { APPLICATION_RATE_LIMIT, seatHasLocker } from "@/lib/constants";
import { formatDate, parseInputDate } from "@/lib/format";
import { getClientIp } from "@/lib/login-rate-limit";
import { prisma } from "@/lib/prisma";
import { siteOrigin } from "@/lib/site";
import { storeAadhaarFile, type AadhaarSide } from "@/lib/aadhaar-storage";
import { selectedAadhaarFiles } from "@/lib/aadhaar-upload";
import { applicationSchema, fieldErrors } from "@/lib/validators";

/**
 * The join form is on the public site, so it defends itself: a hidden field
 * catches the bots that fill every input, an IP cannot apply more than a few
 * times a day, and a mobile or Aadhaar number cannot open a second application
 * while an earlier one is still open.
 */
export async function submitApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Honeypot: browsers never show or fill "companyWebsite", so a value in it
  // proves an automated submitter. Answer politely and forget about it.
  if (String(formData.get("companyWebsite") ?? "").trim() !== "") {
    return successState("Application received. We will get back to you after reviewing it.");
  }

  const parsed = applicationSchema.safeParse({
    name: formData.get("name"),
    mobile: formData.get("mobile"),
    email: formData.get("email"),
    address: formData.get("address"),
    guardianName: formData.get("guardianName"),
    guardianMobile: formData.get("guardianMobile"),
    aadhaarNumber: formData.get("aadhaarNumber"),
    preparingFor: formData.get("preparingFor"),
    otherPreparation: formData.get("otherPreparation"),
    joiningDate: formData.get("joiningDate"),
    seatId: formData.get("seatId"),
    seatType: formData.get("seatType"),
    agreed: formData.get("agreed"),
  });

  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const data = parsed.data;
  const ip = await getClientIp();

  try {
    const since = new Date(Date.now() - APPLICATION_RATE_LIMIT.duplicateWindowDays * 24 * 60 * 60 * 1000);
    const [duplicate, countFromIp] = await Promise.all([
      prisma.application.findFirst({
        where: {
          createdAt: { gte: since },
          OR: [{ mobile: data.mobile }, { aadhaarNumber: data.aadhaarNumber }],
          status: { not: "REJECTED" },
        },
        select: { id: true },
      }),
      ip
        ? prisma.application.count({
            where: {
              ip,
              createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            },
          })
        : Promise.resolve(0),
    ]);

    if (duplicate) {
      return errorState(
        "An application with this mobile or Aadhaar number has already been submitted and is being reviewed.",
      );
    }
    if (countFromIp >= APPLICATION_RATE_LIMIT.perIpPerDay) {
      return errorState("Too many applications from this device today. Try again tomorrow.");
    }

    // The seat is only a request: it is checked here so a stale form cannot
    // request a seat that was taken in the meantime, but it stays available
    // until the owner approves the application and it is assigned.
    const seat = await prisma.seat.findUnique({
      where: { id: data.seatId },
      select: {
        id: true,
        status: true,
        seatNumber: true,
      },
    });

    if (!seat || seat.status !== "AVAILABLE") {
      return errorState("That seat is no longer free. Please choose another seat.", {
        seatId: "Choose an available seat",
      });
    }

    const seatIsLocker = seatHasLocker(seat.seatNumber);

    // The two tick boxes on the form are a filter, but check the seat type here
    // too: a stale form or a hand-made POST must not book the wrong kind of seat.
    if (data.seatType && (seatIsLocker ? "locker" : "non-locker") !== data.seatType) {
      return errorState(
        `That seat is a ${seatIsLocker ? "seat with locker" : "non locker seat"}. Please choose a seat of the type you ticked.`,
        { seatId: "Choose a seat of the type you selected" },
      );
    }

    const selection = selectedAadhaarFiles(formData);
    if (!selection.ok) {
      return errorState(selection.message, { aadhaarScans: selection.fieldMessage });
    }

    // The two columns keep their old names, but they now simply hold the first
    // and second file the applicant picked. A single-file card leaves the
    // second one empty; neither side is required on its own.
    const storedScans: string[] = [];
    for (const [index, file] of selection.files.entries()) {
      const side: AadhaarSide = index === 0 ? "front" : "back";
      const stored = await storeAadhaarFile(file, side);
      if (!stored.ok) {
        return errorState(stored.message, { aadhaarScans: stored.message });
      }
      storedScans.push(stored.stored);
    }

    const joiningDate = parseInputDate(data.joiningDate);

    await prisma.application.create({
      data: {
        name: data.name,
        mobile: data.mobile,
        email: data.email ?? null,
        address: data.address ?? null,
        guardianName: data.guardianName ?? null,
        guardianMobile: data.guardianMobile ?? null,
        aadhaarNumber: data.aadhaarNumber,
        aadhaarFrontUrl: storedScans[0] ?? null,
        aadhaarBackUrl: storedScans[1] ?? null,
        preparingFor: data.preparingFor,
        otherPreparation: null,
        desiredJoiningDate: joiningDate,
        preferredSeatId: seat.id,
        agreed: true,
        ip,
      },
    });

    // Notify the library inbox. Best-effort: a mail failure must never stop the
    // applicant from seeing their confirmation.
    await sendNewApplicationNotice({
      name: data.name,
      mobile: data.mobile,
      email: data.email ?? null,
      address: data.address ?? null,
      guardianName: data.guardianName ?? null,
      guardianMobile: data.guardianMobile ?? null,
      aadhaarNumber: data.aadhaarNumber,
      preparingFor: data.preparingFor,
      desiredJoiningDate: formatDate(joiningDate),
      seatLabel: `Seat ${seat.seatNumber}`,
      adminUrl: `${await siteOrigin()}/applications`,
    }).catch(() => undefined);

    revalidatePath("/applications");
    return successState("Application received. We will get back to you after reviewing it.");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return errorState(prismaErrorMessage(error));
  }
}