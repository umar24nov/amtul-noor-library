"use server";

import { redirect } from "next/navigation";
import { errorState, successState, type ActionState } from "@/lib/action-result";
import {
  applicationEmailIsConfigured,
  sendMemberEmailChangeCodeEmail,
  sendMemberLinkCodeEmail,
} from "@/lib/application-email";
import { maskEmail } from "@/lib/email-mask";
import { getClientIp } from "@/lib/login-rate-limit";
import {
  logMemberActivity,
  logMemberChange,
  MEMBER_AUDIT_ACTIONS,
} from "@/lib/member-audit";
import { ensureFeeDueNotification, writeMemberNotification } from "@/lib/member-notifications";
import { memberCanUsePortal } from "@/lib/member-portal-access";
import { createMemberLinkAccess } from "@/lib/member-link-auth";
import {
  checkMemberLinkOtpLimit,
  createMemberLinkOtpRequest,
  discardMemberLinkOtpRequest,
  verifyMemberLinkCode,
} from "@/lib/member-link-otp";
import { OTP_TTL_MINUTES } from "@/lib/otp-code";
import { prisma } from "@/lib/prisma";
import { requirePortalMemberAccess, revalidatePortal } from "./portal-data";
import {
  fieldErrors,
  memberEmailChangeRequestSchema,
  memberEmailChangeVerifySchema,
  memberLinkTokenSchema,
  memberLinkVerifySchema,
  memberSelfEditSchema,
} from "@/lib/validators";

/**
 * Sends a code to the email saved on the member record. The token is validated
 * against the database rather than trusted from the hidden form field, so a
 * visitor cannot redirect the code to an address of their choosing.
 */
export async function requestMemberLinkCodeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = memberLinkTokenSchema.safeParse({ payToken: formData.get("payToken") });
  if (!parsed.success) {
    return errorState("This payment link is not valid.", fieldErrors(parsed.error));
  }

  const { payToken } = parsed.data;
  const member = await prisma.member.findUnique({
    where: { payToken },
    select: { id: true, email: true, status: true },
  });
  // Keeping a copy of an old link must not keep a left member's access alive.
  if (!member || !memberCanUsePortal(member.status)) {
    return errorState("This payment link is not valid.");
  }
  if (!member.email) {
    return errorState("We do not have an email for this member yet. Please contact the library.");
  }

  const ip = await getClientIp();
  const limit = await checkMemberLinkOtpLimit(payToken, ip);
  if (limit.limited) {
    return errorState(
      `Too many codes requested. Try again in ${limit.retryAfterMinutes} minute${
        limit.retryAfterMinutes === 1 ? "" : "s"
      }.`,
    );
  }

  if (!applicationEmailIsConfigured()) {
    return errorState("Email is not set up yet. Please contact the library.");
  }

  const request = await createMemberLinkOtpRequest(payToken, member.email, ip);
  const sent = await sendMemberLinkCodeEmail({ to: member.email, code: request.code });
  if (!sent.ok) {
    await discardMemberLinkOtpRequest(request.id);
    await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_CODE_REQUESTED, {
      metadata: {
        channel: "Pay link",
        purpose: "ACCESS",
        maskedEmail: maskEmail(member.email),
        reason: "delivery-failed",
      },
    });
    return errorState("Could not send the code. Please try again.");
  }

  await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_CODE_REQUESTED, {
    metadata: {
      channel: "Pay link",
      purpose: "ACCESS",
      maskedEmail: maskEmail(member.email),
      reason: "sent",
    },
  });

  return successState(
    `We sent a code to ${maskEmail(member.email)}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  );
}

/** Checks the code, then issues a short-lived cookie scoped to this member. */
export async function verifyMemberLinkCodeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = memberLinkVerifySchema.safeParse({
    payToken: formData.get("payToken"),
    code: formData.get("code"),
  });
  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { payToken, code } = parsed.data;
  const member = await prisma.member.findUnique({
    where: { payToken },
    select: { id: true, email: true, status: true },
  });
  if (!member || !member.email || !memberCanUsePortal(member.status)) {
    if (member) {
      await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_OTP_FAILED, {
        metadata: { channel: "Pay link", purpose: "ACCESS", reason: "link-not-available" },
      });
    }
    return errorState("This payment link cannot be verified. Please contact the library.");
  }

  const result = await verifyMemberLinkCode(payToken, member.email, code);
  if (!result.ok) {
    await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_OTP_FAILED, {
      metadata: { channel: "Pay link", purpose: "ACCESS", reason: "invalid-or-expired-code" },
    });
    return errorState(result.message);
  }

  // The row is already claimed; removing it keeps a spent code from being tried
  // again if the consumedAt check is ever changed by mistake.
  await prisma.memberLinkOtp.delete({ where: { id: result.id } }).catch(() => {});

  await createMemberLinkAccess({ memberId: member.id, payToken });
  await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_SIGNED_IN, {
    metadata: {
      channel: "Pay link",
      purpose: "ACCESS",
      maskedEmail: maskEmail(member.email),
    },
  });
  await ensureFeeDueNotification(member.id);
  redirect(`/pay/${payToken}`);
}

/** Lets a member correct their own personal details. */
export async function updateMemberDetailsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = memberSelfEditSchema.safeParse({
    payToken: formData.get("payToken"),
    name: formData.get("name"),
    mobile: formData.get("mobile"),
    guardianName: formData.get("guardianName"),
    guardianMobile: formData.get("guardianMobile"),
  });
  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { payToken, ...details } = parsed.data;
  const member = await requirePortalMemberAccess(payToken);
  if (!member) return errorState("Please verify this link before editing your details.");

  const mobile = details.mobile ?? null;
  const guardianName = details.guardianName ?? null;
  const guardianMobile = details.guardianMobile ?? null;

  await prisma.$transaction(async (tx) => {
    await tx.member.update({
      where: { id: member.id },
      data: {
        name: details.name,
        mobile,
        guardianName,
        guardianMobile,
      },
    });

    // Keep the originating application in step, like the admin edit does.
    // Application.mobile is required, so it is only overwritten when the member
    // supplies a number; clearing it on the member record leaves the original
    // application number intact.
    await tx.application.updateMany({
      where: { memberId: member.id },
      data: {
        name: details.name,
        ...(mobile ? { mobile } : {}),
        guardianName,
        guardianMobile,
      },
    });

    await logMemberChange(tx, {
      memberId: member.id,
      action: MEMBER_AUDIT_ACTIONS.MEMBER_SELF_UPDATED,
      actorName: "Member",
      summary: "Member updated their personal details",
      metadata: { channel: "Pay link", purpose: "SELF_EDIT" },
      changes: [
        { field: "name", label: "Name", old: member.name, new: details.name },
        { field: "mobile", label: "Mobile", old: member.mobile, new: mobile },
        { field: "guardianName", label: "Guardian name", old: member.guardianName, new: guardianName },
        { field: "guardianMobile", label: "Guardian mobile", old: member.guardianMobile, new: guardianMobile },
      ],
    });
    await writeMemberNotification(tx, member.id, {
      kind: "DETAILS",
      title: "Details updated",
      body: "Your personal details were updated in the member portal. Contact the library if you did not make this change.",
      suffix: "/settings",
    });
  });

  revalidatePortal(payToken);
  redirect(`/pay/${payToken}/settings`);
}

/** Sends a confirmation code to the new email a member wants to use. */
export async function requestMemberEmailChangeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = memberEmailChangeRequestSchema.safeParse({
    payToken: formData.get("payToken"),
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { payToken, email } = parsed.data;
  const member = await requirePortalMemberAccess(payToken);
  if (!member) return errorState("Please verify this link before changing your email.");
  if (member.email && member.email.toLowerCase() === email) {
    return errorState("That is already the email on your record.", { email: "Already your email" });
  }

  const ip = await getClientIp();
  const limit = await checkMemberLinkOtpLimit(payToken, ip);
  if (limit.limited) {
    return errorState(
      `Too many codes requested. Try again in ${limit.retryAfterMinutes} minute${
        limit.retryAfterMinutes === 1 ? "" : "s"
      }.`,
    );
  }

  if (!applicationEmailIsConfigured()) {
    return errorState("Email is not set up yet. Please contact the library.");
  }

  const request = await createMemberLinkOtpRequest(payToken, email, ip, "EMAIL_CHANGE");
  const sent = await sendMemberEmailChangeCodeEmail({ to: email, code: request.code });
  if (!sent.ok) {
    await discardMemberLinkOtpRequest(request.id);
    await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_CODE_REQUESTED, {
      metadata: {
        channel: "Pay link",
        purpose: "EMAIL_CHANGE",
        maskedEmail: maskEmail(email),
        reason: "delivery-failed",
      },
    });
    return errorState("Could not send the code. Please try again.");
  }

  await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_CODE_REQUESTED, {
    metadata: {
      channel: "Pay link",
      purpose: "EMAIL_CHANGE",
      maskedEmail: maskEmail(email),
      reason: "sent",
    },
  });

  return successState(
    `We sent a code to ${maskEmail(email)}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  );
}

/** Confirms the new email, then makes it the address future codes go to. */
export async function verifyMemberEmailChangeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = memberEmailChangeVerifySchema.safeParse({
    payToken: formData.get("payToken"),
    email: formData.get("email"),
    code: formData.get("code"),
  });
  if (!parsed.success) {
    return errorState("Please check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { payToken, email, code } = parsed.data;
  const member = await requirePortalMemberAccess(payToken);
  if (!member) return errorState("Please verify this link before changing your email.");

  const result = await verifyMemberLinkCode(payToken, email, code, "EMAIL_CHANGE");
  if (!result.ok) {
    await logMemberActivity(member.id, MEMBER_AUDIT_ACTIONS.MEMBER_OTP_FAILED, {
      metadata: {
        channel: "Pay link",
        purpose: "EMAIL_CHANGE",
        maskedEmail: maskEmail(email),
        reason: "invalid-or-expired-code",
      },
    });
    return errorState(result.message);
  }

  await prisma.memberLinkOtp.delete({ where: { id: result.id } }).catch(() => {});

  await prisma.$transaction(async (tx) => {
    await tx.member.update({ where: { id: member.id }, data: { email } });
    await tx.application.updateMany({ where: { memberId: member.id }, data: { email } });
    await logMemberChange(tx, {
      memberId: member.id,
      action: MEMBER_AUDIT_ACTIONS.EMAIL_CHANGED,
      actorName: "Member",
      summary: "Member confirmed a new email address",
      metadata: {
        channel: "Pay link",
        purpose: "EMAIL_CHANGE",
        maskedEmail: maskEmail(email),
      },
      changes: [{ field: "email", label: "Email", old: member.email, new: email }],
    });
    await writeMemberNotification(tx, member.id, {
      kind: "SECURITY",
      title: "Sign-in email changed",
      body: `Your sign-in email is now ${maskEmail(email)}. Contact the library if you did not make this change.`,
      suffix: "/settings",
    });
  });

  revalidatePortal(payToken);
  redirect(`/pay/${payToken}/email`);
}
