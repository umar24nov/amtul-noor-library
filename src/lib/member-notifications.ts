import "server-only";

import {
  currentMonthKey,
  formatDate,
  formatINR,
  formatMonth,
  monthKeyFromInputDate,
} from "@/lib/format";
import { pendingDueDate } from "@/lib/payments";
import { prisma } from "@/lib/prisma";
import { effectiveMemberFee, getMemberFee, getMonthlyFee } from "@/lib/settings";
import type { Prisma } from "@/generated/prisma/client";

/** Icons and tones in the bell are chosen from this closed vocabulary. */
export const MEMBER_NOTIFICATION_KINDS = [
  "RECEIPT",
  "FEE_DUE",
  "SEAT",
  "FEE",
  "DETAILS",
  "SECURITY",
  "GENERAL",
] as const;

export type MemberNotificationKind = (typeof MEMBER_NOTIFICATION_KINDS)[number];

export type MemberNotificationItem = {
  id: number;
  kind: MemberNotificationKind;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  /** Relative label rendered on the server, so hydration never disagrees. */
  timeLabel: string;
};

type NotificationWriter = Prisma.TransactionClient | typeof prisma;

type WriteInput = {
  kind: MemberNotificationKind;
  title: string;
  body: string;
  /** Portal-relative path, e.g. "/payments/history". Resolved to the pay link here. */
  suffix?: string;
  /** Repeated notices with the same key replace the older one. */
  dedupeKey?: string;
};

function isKind(value: string): value is MemberNotificationKind {
  return (MEMBER_NOTIFICATION_KINDS as readonly string[]).includes(value);
}

/**
 * Writes one member-facing notice. The bell is a convenience, never a reason
 * to fail a payment or an edit, so every database failure is swallowed here.
 * Members without a pay link have no portal to show the notice in.
 */
export async function writeMemberNotification(
  tx: NotificationWriter,
  memberId: number,
  input: WriteInput,
): Promise<void> {
  try {
    const member = await tx.member.findUnique({
      where: { id: memberId },
      select: { payToken: true },
    });
    if (!member?.payToken) return;

    const fields = {
      kind: input.kind,
      title: input.title,
      body: input.body,
      href: input.suffix ? `/pay/${member.payToken}${input.suffix}` : null,
    };

    if (input.dedupeKey) {
      await tx.memberNotification.upsert({
        where: { dedupeKey: input.dedupeKey },
        create: { ...fields, member: { connect: { id: memberId } }, dedupeKey: input.dedupeKey },
        update: { ...fields, readAt: null, createdAt: new Date() },
      });
      return;
    }

    await tx.memberNotification.create({
      data: { ...fields, member: { connect: { id: memberId } } },
    });
  } catch {
    // Notifications are best effort. The originating action has already
    // succeeded and must not be rolled back by a bell write.
  }
}

/** Silences an old "fee due" notice once the month has been paid. */
export async function dismissFeeDueNotification(
  tx: NotificationWriter,
  memberId: number,
  month: string,
): Promise<void> {
  try {
    await tx.memberNotification.updateMany({
      where: { memberId, dedupeKey: `FEE_DUE:${month}`, readAt: null },
      data: { readAt: new Date() },
    });
  } catch {
    // Best effort, like the write above.
  }
}

/** A payment was recorded: tell the member their receipt is ready to download. */
export async function notifyReceiptReady(
  tx: NotificationWriter,
  memberId: number,
  months: string[],
): Promise<void> {
  if (months.length === 0) return;
  const label =
    months.length === 1
      ? formatMonth(months[0])
      : `${formatMonth(months[0])} – ${formatMonth(months[months.length - 1])}`;

  for (const month of months) await dismissFeeDueNotification(tx, memberId, month);
  await writeMemberNotification(tx, memberId, {
    kind: "RECEIPT",
    title: "Receipt generated",
    body: `Your receipt for ${label} is ready. Open Payments → History to view or download it.`,
    suffix: "/payments/history",
    dedupeKey: `RECEIPT:${memberId}:${months[0]}`,
  });
}

/**
 * Creates or refreshes the unread "fee due" notice for one month. Safe to call
 * on every sign-in and every reminder: the dedupe key keeps one row per month.
 */
export async function ensureFeeDueNotification(
  memberId: number,
  month: string = currentMonthKey(),
): Promise<void> {
  try {
    const [member, standardFee, memberFee] = await Promise.all([
      prisma.member.findUnique({
        where: { id: memberId },
        select: {
          joiningDate: true,
          status: true,
          payments: {
            where: { month },
            select: { status: true, amount: true },
          },
        },
      }),
      getMonthlyFee(),
      getMemberFee(memberId),
    ]);

    if (!member || member.status !== "ACTIVE") return;
    // A month before the member joined is never billed.
    if (monthKeyFromInputDate(member.joiningDate.toISOString()) > month) return;

    const fee = effectiveMemberFee(memberFee, standardFee);
    if (fee <= 0) return;

    const collected = member.payments
      .filter((payment) => payment.status === "PAID" || payment.status === "WAIVED")
      .reduce((total, payment) => total + Number(payment.amount), 0);
    if (collected >= fee) {
      await dismissFeeDueNotification(prisma, memberId, month);
      return;
    }

    const dueDate = pendingDueDate(month, member.joiningDate);
    await writeMemberNotification(prisma, memberId, {
      kind: "FEE_DUE",
      title: `Fee due for ${formatMonth(month)}`,
      body: `${formatINR(fee - collected)} is due on ${formatDate(dueDate)}. Pay at the library or online from the Payments page.`,
      suffix: "/payments",
      dedupeKey: `FEE_DUE:${month}`,
    });
  } catch {
    // A stale notice is preferable to a failed sign-in.
  }
}

function timeLabel(value: Date): string {
  const diff = Date.now() - value.getTime();
  if (!Number.isFinite(diff) || diff < 0) return "Just now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

/** Recent notices for the bell, newest first, with dates serialised for the client. */
export async function listMemberNotifications(
  memberId: number,
): Promise<MemberNotificationItem[]> {
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const rows = await prisma.memberNotification.findMany({
    where: { memberId, createdAt: { gte: cutoff } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      kind: true,
      title: true,
      body: true,
      href: true,
      readAt: true,
      createdAt: true,
    },
  });

  return rows.map((row) => ({
    id: row.id,
    kind: isKind(row.kind) ? row.kind : "GENERAL",
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.readAt?.toISOString() ?? null,
    timeLabel: timeLabel(row.createdAt),
  }));
}
