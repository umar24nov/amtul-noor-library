"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorState, prismaErrorMessage, successState, type ActionState } from "@/lib/action-result";
import { logActivity } from "@/lib/activity";
import { getSession } from "@/lib/auth";
import { actionPermission, canAny } from "@/lib/permissions";
import { formatINR, monthKeyFromInputDate, parseInputDate } from "@/lib/format";
import { nextMemberId, nextPaymentId, newPayToken, newReceiptToken } from "@/lib/ids";
import {
  markGapMonthsNotApplicable,
  recordThreePlusOneOffer,
  syncPendingAmounts,
} from "@/lib/membership";
import { dateInputSchema, memberFormSchema, fieldErrors, markLeftSchema } from "@/lib/validators";
import { prisma } from "@/lib/prisma";
import {
  effectiveMemberFee,
  getMemberFee,
  getMonthlyFee,
  memberFeeKey,
  memberFeesByMemberId,
  withMemberFees,
} from "@/lib/settings";
import { listMembers } from "@/lib/queries";
import {
  DEFAULT_MEMBER_SORT,
  isMemberSort,
  MONTH_KEY_PATTERN,
  monthlyFeeForSeat,
  seatHasLocker as lockerForSeatNumber,
} from "@/lib/constants";
import { logMemberChange, MEMBER_AUDIT_ACTIONS, type MemberAuditChange } from "@/lib/member-audit";
import { notifyReceiptReady, writeMemberNotification } from "@/lib/member-notifications";

function revalidateAll() {
  revalidatePath("/dashboard");
  revalidatePath("/members");
  // The member detail page is a dynamic route, so it needs its own call with
  // the route pattern and "page" type. Revalidating "/members" alone refreshes
  // the list but leaves "/members/<id>" showing the pre-edit details until a
  // manual reload — the "edit only seems to save after refresh" report.
  revalidatePath("/members/[id]", "page");
  revalidatePath("/payments");
  revalidatePath("/reminders");
  revalidatePath("/");
}

/**
 * Returns the next batch of rows for the scrolling members list.
 *
 * Read-only, and it goes through the same listMembers query as the page so a
 * batch that arrives by scrolling cannot disagree with a full page load.
 */
export async function loadMoreMembersAction(filters: {
  q?: string;
  status?: string;
  sort?: string;
  page?: number;
}) {
  const session = await getSession();
  if (!session || !canAny(session, ["MEMBERS", "SEATS"])) return { members: [], total: 0 };
  const [{ members, total }, standardFee, fees] = await Promise.all([
    listMembers({
      search: filters.q,
      status:
        filters.status === "LEFT" ? "LEFT" : filters.status === "ALL" ? "ALL" : "ACTIVE",
      sort: isMemberSort(filters.sort) ? filters.sort : DEFAULT_MEMBER_SORT,
      page: filters.page ?? 2,
    }),
    getMonthlyFee(),
    memberFeesByMemberId(),
  ]);

  return { members: withMemberFees(members, standardFee, fees), total };
}

function readSeatId(formData: FormData): string | undefined {
  const raw = formData.get("seatId");
  const value = typeof raw === "string" ? raw.trim() : "";
  return value ? value : undefined;
}

/**
 * Joining a member is one transaction: member record, seat assignment and the
 * initial payment. Nothing else has to be re-entered by staff.
 */
export async function createMemberAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("MEMBERS");
  if ("denied" in gate) return gate.denied;
  const parsed = memberFormSchema.safeParse({
    name: formData.get("name"),
    mobile: formData.get("mobile"),
    email: formData.get("email"),
    guardianName: formData.get("guardianName"),
    guardianMobile: formData.get("guardianMobile"),
    joiningDate: formData.get("joiningDate"),
    remarks: formData.get("remarks"),
    seatId: readSeatId(formData),
    monthlyFee: formData.get("monthlyFee"),
    payAmount: formData.get("payAmount"),
    payMode: formData.get("payMode"),
    payMonth: formData.get("payMonth"),
    payDate: formData.get("payDate"),
  });

  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const data = parsed.data;
  const offer3Plus1 = formData.get("offer3Plus1") === "1";
  const wantsPayment =
    offer3Plus1 || (data.payAmount !== undefined && data.payMode !== undefined);
  if (wantsPayment && (!data.payMonth || !data.payDate)) {
    return errorState("Please check the highlighted fields.", {
      payMonth: "Choose the month this payment is for",
      payDate: "Payment date is required",
    });
  }
  if (offer3Plus1 && data.payMode === "OFFER") {
    return errorState("Pick Cash or Online for the paid months of the offer.", {
      payMode: "Cash or Online",
    });
  }

  try {
    const seatId = data.seatId;
    const standardFee = await getMonthlyFee();
    let seatHasLocker = false;

    if (seatId) {
      const seat = await prisma.seat.findUnique({
        where: { id: seatId },
        include: { occupants: { where: { status: "ACTIVE" }, select: { id: true } } },
      });
      if (!seat) {
        return errorState("That seat no longer exists. Pick another seat.", { seatId: "Seat not found" });
      }
      if (seat.occupants.length > 0) {
        return errorState("That seat is already occupied.", { seatId: "Seat is already occupied" });
      }
      seatHasLocker = lockerForSeatNumber(seat.seatNumber);
    }

    const member = await prisma.$transaction(async (tx) => {
      const memberId = await nextMemberId(tx);

      const created = await tx.member.create({
        data: {
          memberId,
          name: data.name,
          mobile: data.mobile,
          email: data.email ?? null,
          guardianName: data.guardianName ?? null,
          guardianMobile: data.guardianMobile ?? null,
          joiningDate: parseInputDate(data.joiningDate),
          remarks: data.remarks ?? null,
          status: "ACTIVE",
          seatId: seatId ?? null,
          payToken: newPayToken(),
        },
        select: { id: true, memberId: true },
      });

      if (seatId) {
        await tx.seat.update({ where: { id: seatId }, data: { status: "OCCUPIED" } });
      }

      // A seat's locker decides its fee. The prepaid offer always uses that
      // price too, so a locker seat cannot be sold at the plain-seat rate.
      const seatFee = monthlyFeeForSeat(seatHasLocker);
      const fee = offer3Plus1 ? seatFee : (data.monthlyFee ?? (seatId ? seatFee : standardFee));
      if (fee !== standardFee) {
        await tx.setting.upsert({
          where: { key: memberFeeKey(created.id) },
          update: { value: String(fee) },
          create: { key: memberFeeKey(created.id), value: String(fee) },
        });
      }

      if (wantsPayment) {
        const startMonth = data.payMonth as string;
        const payDate = parseInputDate(data.payDate as string);

        if (offer3Plus1) {
          await recordThreePlusOneOffer(tx, {
            memberId: created.id,
            startMonth,
            hasLocker: seatHasLocker,
            paymentMode: data.payMode as "CASH" | "ONLINE",
            paymentDate: payDate,
          });
        } else {
          await tx.payment.create({
            data: {
              paymentId: await nextPaymentId(tx),
              memberId: created.id,
              month: startMonth,
              amount: data.payAmount as number,
              paymentMode: data.payMode as "CASH" | "ONLINE" | "OFFER",
              paymentDate: payDate,
              status: "PAID",
              remarks: "Thanks for joining us",
              receiptToken: newReceiptToken(),
            },
          });
        }
      }

      await logMemberChange(tx, {
        memberId: created.id,
        action: MEMBER_AUDIT_ACTIONS.MEMBER_CREATED,
        summary: `Member created — ₹${fee} per month`,
        metadata: { fee, hasLocker: seatHasLocker, offer3Plus1 },
      });

      return created;
    });

    revalidateAll();
    redirect(`/members/${member.id}?joined=1`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return errorState(prismaErrorMessage(error));
  }
}

export async function updateMemberAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await actionPermission("MEMBERS");
  if ("denied" in gate) return gate.denied;
  const parsed = memberFormSchema.safeParse({
    name: formData.get("name"),
    mobile: formData.get("mobile"),
    email: formData.get("email"),
    guardianName: formData.get("guardianName"),
    guardianMobile: formData.get("guardianMobile"),
    joiningDate: formData.get("joiningDate"),
    remarks: formData.get("remarks"),
    seatId: readSeatId(formData),
    monthlyFee: formData.get("monthlyFee"),
  });

  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  // The form submits the public member code (ATN001), not the database id.
  const memberCode = String(formData.get("memberId") ?? "")
    .trim()
    .toUpperCase();
  if (!memberCode) return errorState("Member not found.");

  const data = parsed.data;

  try {
    const existing = await prisma.member.findUnique({
      where: { memberId: memberCode },
      select: {
        id: true,
        seatId: true,
        status: true,
        leavingDate: true,
        name: true,
        mobile: true,
        email: true,
        guardianName: true,
        guardianMobile: true,
        joiningDate: true,
        remarks: true,
      },
    });
    if (!existing) return errorState("Member not found.");

    const seatId = data.seatId ?? null;
    const [standardFee, previousFee] = await Promise.all([
      getMonthlyFee(),
      getMemberFee(existing.id),
    ]);
    let newSeatHasLocker = false;
    let newSeatNumber = "";
    let finalFee = standardFee;

    if (seatId) {
      const seat = await prisma.seat.findUnique({
        where: { id: seatId },
        include: { occupants: { where: { status: "ACTIVE" }, select: { id: true } } },
      });
      if (!seat) {
        return errorState("That seat no longer exists. Pick another seat.", { seatId: "Seat not found" });
      }
      if (seat.occupants.some((occupant) => occupant.id !== existing.id)) {
        return errorState("That seat is already occupied.", { seatId: "Seat is already occupied" });
      }
      if (existing.status === "ACTIVE") {
        const otherSeat = await prisma.member.findFirst({
          where: { id: { not: existing.id }, status: "ACTIVE", seatId },
          select: { id: true },
        });
        if (otherSeat) {
          return errorState("That seat is already assigned to another active member.", {
            seatId: "Seat is already assigned",
          });
        }
      }
      newSeatHasLocker = lockerForSeatNumber(seat.seatNumber);
      newSeatNumber = seat.seatNumber;
    }

    await prisma.$transaction(async (tx) => {
      // A member who had left comes back simply by giving them a seat again.
      // Their joining date is kept, so they hold their original place in the
      // join-date order.
      const rejoining = existing.status === "LEFT" && seatId !== null;
      // A new desk (or the first desk of a returning member) suggests the seat's
      // fee, but an explicit amount — including 0 for an offer — always wins.
      const feeFollowsSeat = seatId !== existing.seatId || rejoining;
      const fee = data.monthlyFee ?? (feeFollowsSeat ? monthlyFeeForSeat(newSeatHasLocker) : standardFee);
      finalFee = fee;

      const email = formData.has("email") ? (data.email ?? null) : undefined;
      const newJoiningDate = parseInputDate(data.joiningDate);
      const newEmail = email;
      const newGuardianName = data.guardianName ?? null;
      const newGuardianMobile = data.guardianMobile ?? null;
      const newRemarks = data.remarks ?? null;

      await tx.member.update({
        where: { id: existing.id },
        data: {
          name: data.name,
          mobile: data.mobile,
          // Only touch the email when the form carried the field, so an older
          // form can never blank a saved address by omitting it.
          email,
          guardianName: newGuardianName,
          guardianMobile: newGuardianMobile,
          joiningDate: newJoiningDate,
          remarks: newRemarks,
          seatId: existing.status === "ACTIVE" || rejoining ? seatId : existing.seatId,
          status: rejoining ? "ACTIVE" : undefined,
          leavingDate: rejoining ? null : undefined,
        },
      });

      // The application that produced this member keeps its own copy of the
      // personal details. Copy the corrected values across so the two screens
      // never disagree about the same person.
      await tx.application.updateMany({
        where: { memberId: existing.id },
        data: {
          name: data.name,
          mobile: data.mobile,
          email,
          guardianName: data.guardianName ?? null,
          guardianMobile: data.guardianMobile ?? null,
          desiredJoiningDate: parseInputDate(data.joiningDate),
        },
      });

      if (existing.status === "ACTIVE" || rejoining) {
        const oldSeatId = existing.seatId;
        if (oldSeatId && oldSeatId !== seatId) {
          await tx.seat.update({
            where: { id: oldSeatId },
            data: { status: "AVAILABLE" },
          });
          await logMemberChange(tx, {
            memberId: existing.id,
            action: oldSeatId && seatId ? MEMBER_AUDIT_ACTIONS.SEAT_CHANGED : MEMBER_AUDIT_ACTIONS.SEAT_RELEASED,
            summary: oldSeatId && seatId ? "Seat changed" : "Seat released",
            metadata: { oldSeatId, newSeatId: seatId },
          });
        }
        if (seatId && oldSeatId !== seatId && !(oldSeatId && oldSeatId !== seatId)) {
          await tx.seat.update({ where: { id: seatId }, data: { status: "OCCUPIED" } });
          await logMemberChange(tx, {
            memberId: existing.id,
            action: MEMBER_AUDIT_ACTIONS.SEAT_ASSIGNED,
            summary: "Seat assigned",
            metadata: { oldSeatId, newSeatId: seatId },
          });
        } else if (seatId && oldSeatId !== seatId) {
          await tx.seat.update({ where: { id: seatId }, data: { status: "OCCUPIED" } });
        }

        if (oldSeatId !== seatId) {
          await writeMemberNotification(tx, existing.id, {
            kind: "SEAT",
            title: seatId ? "Seat updated" : "Seat released",
            body: seatId
              ? `Your seat is now ${newSeatNumber}. Check My details for the latest information.`
              : "Your seat has been released. Contact the library if you think this is a mistake.",
            suffix: "/details",
          });
        }
      }

      if (fee !== standardFee) {
        await tx.setting.upsert({
          where: { key: memberFeeKey(existing.id) },
          update: { value: String(fee) },
          create: { key: memberFeeKey(existing.id), value: String(fee) },
        });
      } else {
        await tx.setting.deleteMany({ where: { key: memberFeeKey(existing.id) } });
      }

      if (fee !== (previousFee ?? standardFee)) {
        await logMemberChange(tx, {
          memberId: existing.id,
          action: MEMBER_AUDIT_ACTIONS.FEE_CHANGED,
          summary: `Monthly fee changed to ₹${fee}${feeFollowsSeat ? (newSeatHasLocker ? " (locker seat)" : " (plain seat)") : ""}`,
          changes: [
            {
              field: "monthlyFee",
              label: "Monthly fee",
              old: previousFee ?? standardFee,
              new: fee,
            },
          ],
          metadata: { fee, hasLocker: newSeatHasLocker, feeFollowsSeat },
        });
        await writeMemberNotification(tx, existing.id, {
          kind: "FEE",
          title: "Monthly fee changed",
          body: `Your monthly fee is now ${formatINR(fee)}. Unpaid months have been updated to the new amount.`,
          suffix: "/payments",
        });
      }

      // A returning member was away for the months between the one they left in
      // and the one they come back in; mark those so they are never billed. This
      // runs before the fee sync below, so a stale PENDING row in the gap is
      // turned into NOT_APPLICABLE rather than re-priced as a real month.
      if (rejoining) {
        await markGapMonthsNotApplicable(
          tx,
          existing.id,
          existing.leavingDate,
          newJoiningDate,
        );
        await logMemberChange(tx, {
          memberId: existing.id,
          action: MEMBER_AUDIT_ACTIONS.MEMBER_REJOINED,
          summary: "Member rejoined",
        });
      }

      const changes: MemberAuditChange[] = [];
      if (existing.name !== data.name) changes.push({ field: "name", label: "Name", old: existing.name, new: data.name });
      if ((existing.mobile || "") !== (data.mobile || "")) changes.push({ field: "mobile", label: "Mobile", old: existing.mobile, new: data.mobile });
      if (formData.has("email") && (existing.email || null) !== newEmail) changes.push({ field: "email", label: "Email", old: existing.email, new: newEmail });
      if ((existing.guardianName || null) !== newGuardianName) changes.push({ field: "guardianName", label: "Guardian name", old: existing.guardianName, new: newGuardianName });
      if ((existing.guardianMobile || null) !== newGuardianMobile) changes.push({ field: "guardianMobile", label: "Guardian mobile", old: existing.guardianMobile, new: newGuardianMobile });
      if (existing.joiningDate.getTime() !== newJoiningDate.getTime()) changes.push({ field: "joiningDate", label: "Joining date", old: existing.joiningDate.toISOString().slice(0, 10), new: newJoiningDate.toISOString().slice(0, 10) });
      if ((existing.remarks || null) !== newRemarks) changes.push({ field: "remarks", label: "Remarks", old: existing.remarks, new: newRemarks });
      if (existing.seatId !== (existing.status === "ACTIVE" || rejoining ? seatId : existing.seatId)) {
        // seat change logged separately below if needed
      }

      if (changes.length > 0 && !rejoining) {
        await logMemberChange(tx, {
          memberId: existing.id,
          action: MEMBER_AUDIT_ACTIONS.MEMBER_UPDATED,
          summary: `Updated ${changes.map((c) => c.label.toLowerCase()).join(", ")}`,
          changes,
        });
      } else if (changes.length > 0 && rejoining) {
        await logMemberChange(tx, {
          memberId: existing.id,
          action: MEMBER_AUDIT_ACTIONS.MEMBER_UPDATED,
          summary: `Updated ${changes.map((c) => c.label.toLowerCase()).join(", ")}`,
          changes,
        });
      }

      if (changes.length > 0) {
        await writeMemberNotification(tx, existing.id, {
          kind: "DETAILS",
          title: "Details updated by the library",
          body: "The library updated your membership details. Check My details for the latest information.",
          suffix: "/details",
        });
      }

      // Unpaid months follow the fee just worked out; paid history is untouched.
      await syncPendingAmounts(tx, existing.id, fee);
    });

    revalidateAll();
    return successState(
      finalFee !== (previousFee ?? standardFee)
        ? `Member details updated. Monthly fee is now ₹${finalFee}.`
        : "Member details updated.",
    );
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

/** Leaving keeps every record, releases the seat and never deletes anything. */
export async function markMemberLeftAction(formData: FormData): Promise<ActionState> {
  const gate = await actionPermission("MEMBERS");
  if ("denied" in gate) return gate.denied;

  const parsed = markLeftSchema.safeParse({
    memberId: formData.get("memberId"),
    leavingDate: formData.get("leavingDate"),
  });

  if (!parsed.success) {
    return errorState("Enter a valid leaving date.", fieldErrors(parsed.error));
  }

  try {
    const leavingDate = parseInputDate(parsed.data.leavingDate);
    let found = false;

    await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({
        where: { id: parsed.data.memberId },
        select: { id: true, seatId: true },
      });
      if (!member) return;

      found = true;
      await tx.member.update({
        where: { id: member.id },
        data: { status: "LEFT", leavingDate, seatId: null },
      });

      if (member.seatId) {
        await tx.seat.update({
          where: { id: member.seatId },
          data: { status: "AVAILABLE" },
        });
      }

      await logMemberChange(tx, {
        memberId: member.id,
        action: MEMBER_AUDIT_ACTIONS.MEMBER_MARKED_LEFT,
        summary: "Marked as left",
        metadata: { leavingDate: leavingDate.toISOString().slice(0, 10), seatReleased: Boolean(member.seatId) },
      });
    });

    if (!found) return errorState("Member not found.");

    revalidateAll();
    return successState("Member marked as left.");
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

/**
 * Permanently removes a member.
 *
 * This is the destructive option the owner asked for: their payment history is
 * deleted with them (by the cascade) and their seat is released and marked
 * available. Applications they came from are unlinked but kept.
 */
export async function deleteMemberAction(memberId: number): Promise<ActionState> {
  const gate = await actionPermission("MEMBERS");
  if ("denied" in gate) return gate.denied;
  if (!Number.isInteger(memberId) || memberId <= 0) {
    return errorState("Member not found.");
  }

  try {
    const member = await prisma.member.findUnique({
      where: { id: memberId },
      select: { id: true, seatId: true, memberId: true, name: true },
    });
    if (!member) return errorState("Member not found.");

    const description = `Member ${member.memberId} (${member.name}) deleted`;
    await prisma.$transaction(async (tx) => {
      if (member.seatId) {
        await tx.seat.update({
          where: { id: member.seatId },
          data: { status: "AVAILABLE" },
        });
      }
      await tx.setting.deleteMany({ where: { key: memberFeeKey(member.id) } });
      // Written before the delete: the row keeps its label and is detached from
      // the member rather than cascading away with the rest of the history.
      await logMemberChange(tx, {
        memberId: member.id,
        action: MEMBER_AUDIT_ACTIONS.MEMBER_DELETED,
        summary: description,
        metadata: { channel: "Admin", memberCode: member.memberId },
      });
      await tx.member.delete({ where: { id: member.id } });
    });

    const session = await getSession();
    await logActivity(
      "DELETED",
      { id: session?.userId ?? null, email: session?.email ?? "System" },
      description,
    );

    revalidateAll();
    return successState("Member deleted.");
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

/**
 * Applies the 3+1 prepaid offer for a member starting from a given month.
 *
 * The four month rows are rewritten from scratch so an older ₹700-per-month
 * offer cannot linger next to the corrected one. The member's fee is set from
 * their desk as well, keeping future pending months in step with the offer.
 */
export async function applyThreePlusOneOfferAction(formData: FormData): Promise<ActionState> {
  const gate = await actionPermission("MEMBERS");
  if ("denied" in gate) return gate.denied;

  const memberPk = Number(formData.get("memberId"));
  const startMonth = String(formData.get("startMonth") || "").trim();
  const requestedMode = String(formData.get("payMode") || "CASH").trim().toUpperCase();
  const payDateRaw = String(formData.get("payDate") || "").trim();

  if (!Number.isInteger(memberPk) || memberPk <= 0) return errorState("Member not found.");
  if (!MONTH_KEY_PATTERN.test(startMonth)) return errorState("Choose a valid start month.", { startMonth: "Choose a valid month" });
  if (requestedMode !== "CASH" && requestedMode !== "ONLINE") {
    return errorState("Pick Cash or Online for the prepaid payment.", { payMode: "Cash or Online" });
  }
  const payMode = requestedMode;

  try {
    const member = await prisma.member.findUnique({
      where: { id: memberPk },
      select: {
        id: true,
        name: true,
        joiningDate: true,
        seat: { select: { seatNumber: true } },
      },
    });
    if (!member) return errorState("Member not found.");

    const hasLocker = member.seat ? lockerForSeatNumber(member.seat.seatNumber) : false;
    const monthlyFee = monthlyFeeForSeat(hasLocker);
    const joinedMonth = monthKeyFromInputDate(member.joiningDate.toISOString());
    if (startMonth < joinedMonth) {
      return errorState(`Start month cannot be before joining month (${joinedMonth}).`, { startMonth: "Before joining month" });
    }

    const parsedPayDate = payDateRaw ? dateInputSchema.safeParse(payDateRaw) : null;
    if (parsedPayDate && !parsedPayDate.success) {
      return errorState("Enter a valid payment date.", { payDate: "Enter a valid date" });
    }
    // A blank date is still allowed here and means today; a filled-in one has
    // just been checked as a real calendar date before it reaches the database.
    const payDate = parsedPayDate?.success ? parseInputDate(parsedPayDate.data) : new Date();
    let offerSummary: { months: string[]; prepaidAmount: number } | null = null;

    await prisma.$transaction(async (tx) => {
      const recorded = await recordThreePlusOneOffer(tx, {
        memberId: memberPk,
        startMonth,
        hasLocker,
        paymentMode: payMode,
        paymentDate: payDate,
        replaceExisting: true,
      });
      offerSummary = { months: recorded.months, prepaidAmount: recorded.prepaidAmount };

      await tx.setting.upsert({
        where: { key: memberFeeKey(memberPk) },
        update: { value: String(monthlyFee) },
        create: { key: memberFeeKey(memberPk), value: String(monthlyFee) },
      });
      await syncPendingAmounts(tx, memberPk, monthlyFee);

      await logMemberChange(tx, {
        memberId: memberPk,
        action: MEMBER_AUDIT_ACTIONS.PAYMENT_RECORDED,
        summary: `Applied 3+1 offer (${recorded.months[0]} to ${recorded.months[3]}) — ₹${recorded.prepaidAmount} paid up front`,
        metadata: {
          offer: "3+1",
          months: recorded.months,
          monthlyFee: String(monthlyFee),
          prepaidAmount: String(recorded.prepaidAmount),
          hasLocker,
          payMode,
          startMonth,
        },
      });
      await notifyReceiptReady(tx, memberPk, recorded.months);
    });

    if (!offerSummary) return errorState("Could not apply the offer.");
    const { months, prepaidAmount } = offerSummary;
    revalidateAll();
    return successState(
      `3+1 offer applied for ${member.name} (${months[0]} to ${months[3]}) — ₹${prepaidAmount} recorded.`,
    );
  } catch (error) {
    return errorState(prismaErrorMessage(error));
  }
}

/** Seat search used by the "Mark as Left" and edit dialogs. */
export async function getMemberForEdit(memberId: number) {
  const session = await getSession();
  if (!session || !canAny(session, ["MEMBERS", "SEATS"])) return null;
  const [member, standardFee, memberFee] = await Promise.all([
    prisma.member.findUnique({
      where: { id: memberId },
      include: { seat: true },
    }),
    getMonthlyFee(),
    getMemberFee(memberId),
  ]);
  if (!member) return null;
  return { ...member, defaultFee: effectiveMemberFee(memberFee, standardFee) };
}