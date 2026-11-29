"use server";

import { revalidatePath } from "next/cache";
import { errorState, prismaErrorMessage, successState, type ActionState } from "@/lib/action-result";
import { actionPermission } from "@/lib/permissions";
import { formatINR, normalizeSeatNumber } from "@/lib/format";
import { monthlyFeeForSeat, seatHasLocker } from "@/lib/constants";
import { syncPendingAmounts } from "@/lib/membership";
import { memberFeeKey } from "@/lib/settings";
import { logMemberChange, MEMBER_AUDIT_ACTIONS } from "@/lib/member-audit";
import { writeMemberNotification } from "@/lib/member-notifications";
import { prisma } from "@/lib/prisma";
import {
  assignSeatSchema,
  fieldErrors,
  seatFormSchema,
  seatRangeFormSchema,
} from "@/lib/validators";
import { z } from "zod";

function revalidateSeats() {
  revalidatePath("/seats");
  revalidatePath("/dashboard");
  revalidatePath("/members");
  revalidatePath("/members/[id]", "page");
  revalidatePath("/payments");
  revalidatePath("/reminders");
  revalidatePath("/");
}

const releaseSeatSchema = z.object({ seatId: z.coerce.number().int().positive() });

/** Assigns a free seat to an active member, refusing duplicates either way. */
export async function assignSeatAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("SEATS");
  if ("denied" in gate) return gate.denied;
  const parsed = assignSeatSchema.safeParse({
    seatId: formData.get("seatId"),
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { seatId, memberId } = parsed.data;

  try {
    const [seat, member] = await Promise.all([
      prisma.seat.findUnique({
        where: { id: seatId },
        include: {
          occupants: { where: { status: "ACTIVE" }, include: { seat: true } },
        },
      }),
      prisma.member.findUnique({ where: { id: memberId } }),
    ]);

    if (!seat) return errorState("That seat no longer exists.");
    if (!member) return errorState("That member no longer exists.");
    if (member.status !== "ACTIVE") {
      return errorState("Only active members can be assigned a seat.");
    }
    if (seat.occupants.length > 0) {
      const name = seat.occupants[0].name;
      return errorState(`Seat ${seat.seatNumber} is already occupied by ${name}.`, {
        seatId: "Seat is already occupied",
      });
    }
    if (member.seatId) {
      const current = await prisma.seat.findUnique({
        where: { id: member.seatId },
        select: { seatNumber: true },
      });
      return errorState(
        `${member.name} already has seat ${current?.seatNumber ?? ""}. Release that seat first.`,
        { memberId: "Member already has a seat" },
      );
    }

    // The number decides the fee: 23-44 are 800 a month, 1-22 are 700.
    // Pending rows follow the new fee; paid rows stay as they were recorded.
    const fee = monthlyFeeForSeat(seatHasLocker(seat.seatNumber));
    await prisma.$transaction(async (tx) => {
      await tx.member.update({ where: { id: memberId }, data: { seatId } });
      await tx.seat.update({ where: { id: seatId }, data: { status: "OCCUPIED" } });
      await tx.setting.upsert({
        where: { key: memberFeeKey(memberId) },
        update: { value: String(fee) },
        create: { key: memberFeeKey(memberId), value: String(fee) },
      });
      await syncPendingAmounts(tx, memberId, fee);
      await logMemberChange(tx, {
        memberId,
        action: MEMBER_AUDIT_ACTIONS.SEAT_ASSIGNED,
        summary: `Seat assigned — monthly fee set to ₹${fee}${seatHasLocker(seat.seatNumber) ? " (locker seat)" : ""}`,
        metadata: { seatId, hasLocker: seatHasLocker(seat.seatNumber), fee },
      });
      await writeMemberNotification(tx, memberId, {
        kind: "SEAT",
        title: "Seat assigned",
        body: `Seat ${normalizeSeatNumber(seat.seatNumber)} has been assigned to you. Your monthly fee is ${formatINR(fee)}.`,
        suffix: "/details",
      });
    });

    revalidateSeats();
    return successState(
      `Seat ${seat.seatNumber} assigned to ${member.name}. Monthly fee set to ₹${fee}.`,
    );
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

/** Frees a seat. The member keeps every other detail. */
export async function releaseSeatAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("SEATS");
  if ("denied" in gate) return gate.denied;
  const parsed = releaseSeatSchema.safeParse({ seatId: formData.get("seatId") });
  if (!parsed.success) return errorState("That seat no longer exists.");

  try {
    const seat = await prisma.seat.findUnique({
      where: { id: parsed.data.seatId },
      include: { occupants: { where: { status: "ACTIVE" } } },
    });
    if (!seat) return errorState("That seat no longer exists.");

    await prisma.$transaction(async (tx) => {
      await tx.member.updateMany({
        where: { seatId: seat.id, status: "ACTIVE" },
        data: { seatId: null },
      });
      await tx.seat.update({ where: { id: seat.id }, data: { status: "AVAILABLE" } });
      for (const occupant of seat.occupants) {
        await logMemberChange(tx, {
          memberId: occupant.id,
          action: MEMBER_AUDIT_ACTIONS.SEAT_RELEASED,
          summary: `Seat ${normalizeSeatNumber(seat.seatNumber)} released`,
          changes: [
            {
              field: "seatId",
              label: "Seat",
              old: normalizeSeatNumber(seat.seatNumber),
              new: null,
            },
          ],
          metadata: { channel: "Seats" },
        });
        await writeMemberNotification(tx, occupant.id, {
          kind: "SEAT",
          title: "Seat released",
          body: `Seat ${normalizeSeatNumber(seat.seatNumber)} has been released. Contact the library if you think this is a mistake.`,
          suffix: "/details",
        });
      }
    });

    revalidateSeats();
    return successState(`Seat ${seat.seatNumber} is now available.`);
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

export async function addSeatAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("SEATS");
  if ("denied" in gate) return gate.denied;
  const parsed = seatFormSchema.safeParse({
    seatNumber: formData.get("seatNumber"),
  });
  if (!parsed.success) {
    return errorState("Please check the seat number.", fieldErrors(parsed.error));
  }

  const seatNumber = normalizeSeatNumber(parsed.data.seatNumber);

  try {
    await prisma.seat.create({
      data: {
        seatNumber,
        seatOrder: Number(seatNumber),
        status: "AVAILABLE",
        hasLocker: seatHasLocker(seatNumber),
      },
    });
    revalidateSeats();
    return successState(`Seat ${seatNumber} added.`);
  } catch (error) {
    return errorState(
      error instanceof Error && error.message.includes("Unique constraint")
        ? `Seat ${seatNumber} already exists.`
        : prismaErrorMessage(error),
    );
  }
}

export async function addSeatRangeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("SEATS");
  if ("denied" in gate) return gate.denied;
  const parsed = seatRangeFormSchema.safeParse({
    from: formData.get("from"),
    to: formData.get("to"),
  });
  if (!parsed.success) {
    return errorState("Please check the seat range.", fieldErrors(parsed.error));
  }

  const from = Number(parsed.data.from);
  const to = Number(parsed.data.to);
  if (to < from) return errorState("The last seat must not be before the first seat.");

  try {
    const existing = await prisma.seat.findMany({
      where: { seatNumber: { in: rangeNumbers(from, to) } },
      select: { seatNumber: true },
    });
    const taken = new Set(existing.map((seat) => seat.seatNumber));
    const toCreate = rangeNumbers(from, to)
      .filter((seatNumber) => !taken.has(seatNumber))
      .map((seatNumber) => ({
        seatNumber,
        seatOrder: Number(seatNumber),
        hasLocker: seatHasLocker(seatNumber),
      }));

    if (toCreate.length === 0) {
      return errorState("Every seat in that range already exists.");
    }

    await prisma.seat.createMany({ data: toCreate });
    revalidateSeats();
    return successState(
      `${toCreate.length} ${toCreate.length === 1 ? "seat" : "seats"} added${
        taken.size > 0 ? `, ${taken.size} already existed` : ""
      }.`,
    );
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

function rangeNumbers(from: number, to: number): string[] {
  const values: string[] = [];
  for (let value = from; value <= to; value += 1) {
    values.push(normalizeSeatNumber(value));
  }
  return values;
}

export async function deleteSeatAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("SEATS");
  if ("denied" in gate) return gate.denied;
  const parsed = releaseSeatSchema.safeParse({ seatId: formData.get("seatId") });
  if (!parsed.success) return errorState("That seat no longer exists.");

  try {
    const seat = await prisma.seat.findUnique({
      where: { id: parsed.data.seatId },
      include: { occupants: { where: { status: "ACTIVE" } } },
    });
    if (!seat) return errorState("That seat no longer exists.");
    if (seat.occupants.length > 0) {
      return errorState(
        `Seat ${seat.seatNumber} is occupied by ${seat.occupants[0].name}. Release it first.`,
      );
    }

    await prisma.seat.delete({ where: { id: seat.id } });
    revalidateSeats();
    return successState(`Seat ${seat.seatNumber} deleted.`);
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}
