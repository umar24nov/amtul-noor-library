import { z } from "zod";
import { INPUT_DATE_PATTERN, MONTH_KEY_PATTERN, SEAT_COUNT, SUPPORT_TOPICS } from "@/lib/constants";

const emptyToUndefined = (value: unknown) => {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const optionalText = (max: number) =>
  z.preprocess(emptyToUndefined, z.string().max(max, `Must be ${max} characters or fewer`).optional());

export { optionalText };

/**
 * Indian mobile numbers: 10 digits starting with 6-9. Spaces, dashes, + and a
 * leading +91 are tolerated and normalised away.
 */
export const mobileSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s\-\+()]/g, "").replace(/^91(?=\d{10}$)/, ""))
  .refine((value) => /^\d{10}$/.test(value), "Enter a 10 digit mobile number")
  .refine((value) => /^[6-9]/.test(value), "Mobile number must start with 6, 7, 8 or 9");

export const optionalMobileSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s\-\+()]/g, "").replace(/^91(?=\d{10}$)/, ""))
    .refine((value) => /^\d{10}$/.test(value), "Enter a 10 digit mobile number")
    .refine((value) => /^[6-9]/.test(value), "Mobile number must start with 6, 7, 8 or 9")
    .optional(),
);

/**
 * Optional email, used only to send receipts. Not every member has one yet, so
 * an empty value is accepted and stored as null.
 */
export const optionalEmailSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .toLowerCase()
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address")
    .optional(),
);

/**
 * A real calendar date, not just something JavaScript can parse. `Date.parse`
 * happily rolls 30 February forward to 2 March, so the UTC round trip below is
 * what actually rejects impossible dates.
 */
export const dateInputSchema = z
  .string()
  .trim()
  .min(1, "Date is required")
  .regex(INPUT_DATE_PATTERN, "Enter a valid date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Enter a valid date");

export const monthKeySchema = z
  .string()
  .trim()
  .regex(MONTH_KEY_PATTERN, "Enter a valid month");

export const seatNumberSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/\D/g, ""))
  .refine((value) => /^\d{1,4}$/.test(value), "Enter a seat number")
  .refine(
    (value) => Number(value) >= 1 && Number(value) <= SEAT_COUNT,
    `Seat number must be between 1 and ${SEAT_COUNT}`,
  );

export const memberFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name is required")
    .max(80, "Name must be 80 characters or fewer"),
  mobile: mobileSchema,
  email: optionalEmailSchema,
  guardianName: optionalText(80),
  guardianMobile: optionalMobileSchema,
  joiningDate: dateInputSchema,
  remarks: optionalText(500),
  seatId: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  monthlyFee: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number("Fee must be a number")
      .int("Fee must be a whole amount")
      .min(0, "Fee cannot be negative")
      .max(100000, "Fee looks too large")
      .optional(),
  ),
  payAmount: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number("Amount must be a number")
      .min(0, "Amount cannot be negative")
      .max(100000, "Amount looks too large")
      .optional(),
  ),
  payMode: z.preprocess(emptyToUndefined, z.enum(["CASH", "ONLINE", "OFFER"]).optional()),
  payMonth: z.preprocess(emptyToUndefined, monthKeySchema.optional()),
  payDate: z.preprocess(emptyToUndefined, dateInputSchema.optional()),
});

export type MemberFormValues = z.input<typeof memberFormSchema>;
export type MemberFormOutput = z.output<typeof memberFormSchema>;

/**
 * A zero amount is a real record: a free month, a full concession, or a member
 * with no fee. Negative amounts are still refused, but no mode or status is
 * forced just to record ₹0.
 */
export const paymentFormSchema = z.object({
  memberId: z.preprocess(emptyToUndefined, z.coerce.number().int().positive("Select a member")),
  amount: z.coerce
    .number({ message: "Amount is required" })
    .min(0, "Amount cannot be negative")
    .max(100000, "Amount looks too large"),
  paymentMode: z.enum(["CASH", "ONLINE", "OFFER"], { message: "Select a payment mode" }),
  paymentDate: dateInputSchema,
  month: monthKeySchema.optional(),
  status: z.enum(["PAID", "PENDING", "WAIVED", "NOT_APPLICABLE", "ON_HOLD"], {
    message: "Select a status",
  }),
  remarks: optionalText(500),
});

export type PaymentFormValues = z.input<typeof paymentFormSchema>;
export type PaymentFormOutput = z.output<typeof paymentFormSchema>;

export const assignSeatSchema = z.object({
  seatId: z.coerce.number().int().positive(),
  memberId: z.coerce.number().int().positive("Select an active member"),
});

/** Aadhaar number: twelve digits, spaces/dashes tolerated and stripped. */
export const aadhaarNumberSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s\-]/g, ""))
  .refine((value) => /^\d{12}$/.test(value), "Aadhaar number must be 12 digits");

/**
 * The public membership application form. `agreed` arrives as "1" only when the
 * applicant ticks the rules checkbox, so the string check is the honest one.
 */
export const applicationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name is required")
    .max(80, "Name must be 80 characters or fewer"),
  mobile: mobileSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address"),
  address: z
    .string()
    .trim()
    .min(1, "Address is required")
    .max(200, "Address must be 200 characters or fewer"),
  guardianName: z
    .string()
    .trim()
    .min(2, "Father / Guardian name is required")
    .max(80, "Father / Guardian name must be 80 characters or fewer"),
  guardianMobile: optionalMobileSchema,
  aadhaarNumber: aadhaarNumberSchema,
  preparingFor: z.string().trim().min(1, "Enter what you are preparing for"),
  joiningDate: dateInputSchema,
  seatId: z.coerce.number("Choose a seat").int("Choose a seat").positive("Choose a seat"),
  /** The seat-type box the applicant ticked, checked again on the server. */
  seatType: z.preprocess(emptyToUndefined, z.enum(["non-locker", "locker"]).optional()),
  agreed: z.string().refine((value) => value === "1", "Please agree to the rules to apply"),
});

export type ApplicationFormValues = z.input<typeof applicationSchema>;
export type ApplicationFormOutput = z.output<typeof applicationSchema>;

/**
 * The owner editing an application from the admin panel. Unlike the public
 * form it does not require a seat or the rules checkbox, and the optional
 * blocks may be left blank.
 */
export const applicationEditSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name is required")
    .max(80, "Name must be 80 characters or fewer"),
  mobile: mobileSchema,
  email: optionalEmailSchema,
  address: optionalText(200),
  guardianName: optionalText(80),
  guardianMobile: optionalMobileSchema,
  aadhaarNumber: aadhaarNumberSchema,
  preparingFor: z.string().trim().min(1, "Enter what they are preparing for"),
  otherPreparation: optionalText(80),
  joiningDate: dateInputSchema,
  notes: optionalText(500),
});

/** A rejection may be sent without a reason; the default wording is used then. */
export const rejectionReasonSchema = optionalText(500);

/**
 * The public help & support form. A visitor with no account writes in, so it
 * asks only for a name, an address to reply to, a topic and the message. The
 * email is required here, unlike the join form, because the whole point is a
 * reply.
 */
export const supportMessageSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name is required")
    .max(80, "Name must be 80 characters or fewer"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address"),
  topic: z.enum(SUPPORT_TOPICS, { message: "Choose a topic" }),
  message: z
    .string()
    .trim()
    .min(10, "Please add a little more detail")
    .max(2000, "Keep your message to 2000 characters or fewer"),
});

export type SupportMessageValues = z.input<typeof supportMessageSchema>;

export const seatFormSchema = z.object({
  seatNumber: seatNumberSchema,
});

export const seatRangeFormSchema = z.object({
  from: seatNumberSchema,
  to: seatNumberSchema,
});

export const markLeftSchema = z.object({
  memberId: z.coerce.number().int().positive(),
  leavingDate: dateInputSchema,
});

export const feeFormSchema = z.object({
  fee: z.coerce
    .number({ message: "Enter the monthly fee" })
    .min(0, "Fee cannot be negative")
    .max(100000, "Monthly fee looks too large"),
});

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
  next: z.string().optional(),
});

/** Password shared by account creation and password resets: at least 8
 *  characters, which is also what the hash-password script insists on. */
const accountPasswordSchema = z
  .string()
  .min(8, "Use at least 8 characters")
  .max(200, "Password must be 200 characters or fewer");

/** Shared by both steps of email-code sign-in, so the address always matches. */
const signInEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Email is required")
  .max(120, "Email must be 120 characters or fewer")
  .email("Enter a valid email address");

export const createUserSchema = z.object({
  name: optionalText(60),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address"),
  roleId: z.coerce.number().int().positive("Choose a role"),
  password: accountPasswordSchema,
});

export type CreateUserFormValues = z.input<typeof createUserSchema>;

/** A full edit of an existing account. The password is optional: leaving it
 *  blank keeps the current one, and a value replaces it. */
export const updateUserSchema = z.object({
  userId: z.coerce.number().int().positive("Account not found"),
  name: optionalText(60),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address"),
  roleId: z.coerce.number().int().positive("Choose a role"),
  password: z.preprocess(emptyToUndefined, accountPasswordSchema.optional()),
});

export const resetPasswordSchema = z.object({
  userId: z.coerce.number().int().positive("Account not found"),
  password: accountPasswordSchema,
});

export const userRoleChangeSchema = z.object({
  userId: z.coerce.number().int().positive("Account not found"),
  roleId: z.coerce.number().int().positive("Choose a role"),
});

export const userToggleSchema = z.object({
  userId: z.coerce.number().int().positive("Account not found"),
});

export const deleteUserSchema = z.object({
  userId: z.coerce.number().int().positive("Account not found"),
});

/** The two abilities a role can grant, mirrored from the RoleLevel enum. */
export const roleLevelSchema = z.enum(["ADMIN", "DAY_TO_DAY"], { message: "Choose a level" });

/** A role's name, chosen by the owner, e.g. "Front desk" or "Owner". */
const roleNameSchema = z
  .string()
  .trim()
  .min(1, "Give the role a name")
  .max(30, "Keep the name to 30 characters or fewer");

export const createRoleSchema = z.object({
  name: roleNameSchema,
  level: roleLevelSchema,
});

export const updateRoleSchema = z.object({
  roleId: z.coerce.number().int().positive("Role not found"),
  name: roleNameSchema,
  level: roleLevelSchema,
});

export const deleteRoleSchema = z.object({
  roleId: z.coerce.number().int().positive("Role not found"),
});

/** A signed-in person editing their own name and sign-in email. */
export const updateProfileSchema = z.object({
  name: optionalText(60),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .max(120, "Email must be 120 characters or fewer")
    .email("Enter a valid email address"),
});

/** Changing your own password. The current one is checked, and the new one is
 *  confirmed, so a typo cannot lock you out. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: accountPasswordSchema,
    confirmPassword: z.string().min(1, "Re-enter the new password"),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });

/** Step one of forgotten-password sign-in: ask for a code by email. */
export const otpRequestSchema = z.object({
  email: signInEmailSchema,
  next: z.string().optional(),
});

/** Step two: the emailed code, plus a confirmed replacement password. */
export const otpVerifySchema = z
  .object({
    email: signInEmailSchema,
    code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digit code"),
    newPassword: accountPasswordSchema,
    confirmPassword: z.string().min(1, "Re-enter the new password"),
    next: z.string().optional(),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });

/** A member's permanent payment link; the token is never taken from a hidden
 *  field without also being checked against the database. */
export const memberLinkTokenSchema = z.object({
  payToken: z.string().trim().regex(/^[0-9a-f]{24,64}$/, "Invalid payment link"),
});

export const memberLinkVerifySchema = memberLinkTokenSchema.extend({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digit code"),
});

/** Personal details a member may correct on their own /pay page. Seat, fee,
 *  joining date, status and internal remarks stay staff-only. */
export const memberSelfEditSchema = memberLinkTokenSchema.extend({
  name: memberFormSchema.shape.name,
  mobile: optionalMobileSchema,
  guardianName: optionalText(80),
  guardianMobile: optionalMobileSchema,
});

const requiredEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Email is required")
  .max(120, "Email must be 120 characters or fewer")
  .email("Enter a valid email address");

export const memberEmailChangeRequestSchema = memberLinkTokenSchema.extend({
  email: requiredEmailSchema,
});

export const memberEmailChangeVerifySchema = memberEmailChangeRequestSchema.extend({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digit code"),
});

/**
 * Public member sign-in. Both steps ask for the same identity so the server can
 * find the saved email without ever accepting an address a visitor supplies as
 * the destination for a code. This keeps the Members entry usable without
 * exposing anyone's pay link or letting the form probe arbitrary inboxes.
 */
export const memberPortalAccessSchema = z.object({
  memberId: z
    .string()
    .trim()
    .min(1, "Member ID is required")
    .max(24, "Member ID looks too long")
    .regex(/^[A-Za-z0-9-]+$/, "Enter a valid member ID"),
  email: signInEmailSchema,
});

export const memberPortalVerifySchema = memberPortalAccessSchema.extend({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digit code"),
});

/** Flattens a Zod error into `{ field: message }` for form rendering. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!result[key]) result[key] = issue.message;
  }
  return result;
}