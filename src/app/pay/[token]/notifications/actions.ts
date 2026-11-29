"use server";

import { requirePortalMemberAccess, revalidatePortal } from "../portal-data";
import { prisma } from "@/lib/prisma";

type Result = { ok: boolean };

/**
 * The bell's actions are reachable without the UI, so each one re-checks the
 * member cookie for this exact pay link and only ever touches that member's rows.
 */
export async function markAllNotificationsReadAction(token: string): Promise<Result> {
  const member = await requirePortalMemberAccess(token);
  if (!member) return { ok: false };

  await prisma.memberNotification.updateMany({
    where: { memberId: member.id, readAt: null },
    data: { readAt: new Date() },
  });
  revalidatePortal(token);
  return { ok: true };
}

export async function markNotificationReadAction(
  token: string,
  notificationId: number,
): Promise<Result> {
  if (!Number.isInteger(notificationId) || notificationId <= 0) return { ok: false };
  const member = await requirePortalMemberAccess(token);
  if (!member) return { ok: false };

  await prisma.memberNotification.updateMany({
    where: { id: notificationId, memberId: member.id },
    data: { readAt: new Date() },
  });
  revalidatePortal(token);
  return { ok: true };
}
