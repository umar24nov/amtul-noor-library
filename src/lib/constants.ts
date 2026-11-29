import type {
  MemberStatus,
  PaymentMode,
  PaymentStatus,
  SeatStatus,
} from "@/generated/prisma/enums";
import type { PermissionKey } from "@/lib/permission-defs";

export const LIBRARY_NAME = "Amtul Noor Library";
export const LIBRARY_TAGLINE = "Your Gateway to Knowledge and Success";

/**
 * Bank details for fee payments (NEFT/bank transfer). Shown on the member's
 * payment page and admin member view so members can pay online.
 */
export const LIBRARY_BANK_ACCOUNT_HOLDER = "SHAHJAHAN";
export const LIBRARY_BANK_ACCOUNT_NUMBER = "0340100100006195";
export const LIBRARY_BANK_IFSC = "PUNB0034010";

/** Where the library is, as written on the sign outside it. */
export const LIBRARY_ADDRESS =
  "Rampur Chungi, Eidgah Enclave, Farukh Colony, Purani Tehsil, Roorkee, Uttarakhand 247667";

/**
 * The owner's own Google Maps short link.
 *
 * This is what the landing page links to when someone taps the map. A short
 * link is preferred over a plain search URL because it lands on the exact pin
 * rather than on a search for the street name.
 */
export const LIBRARY_MAPS_URL = "https://maps.app.goo.gl/rsakEZxavT21S8C16";

/**
 * The library's main number. Every WhatsApp link, call button and mention of a
 * number on the public site uses this one.
 */
export const LIBRARY_PHONE = "8273306126";

/**
 * A second number, listed so anyone who cannot get through on the main line
 * still has one. Not a WhatsApp link: only the main number is answered there,
 * so offering a chat that goes nowhere would be worse than showing no button.
 */
export const LIBRARY_PHONE_ALT = "9389632856";

/**
 * Tap to open a chat with the main number. `wa.me` needs the number in
 * international form with no `+`, `0` or spaces, so the country code goes on
 * here rather than at every call site.
 */
export const LIBRARY_WHATSAPP_URL = `https://wa.me/91${LIBRARY_PHONE}`;

/** `tel:` link, which wants the number in international form too. */
export const LIBRARY_PHONE_URL = `tel:+91${LIBRARY_PHONE}`;
export const LIBRARY_PHONE_ALT_URL = `tel:+91${LIBRARY_PHONE_ALT}`;

/** The library's email address, for people who prefer writing to calling. */
export const LIBRARY_EMAIL = "amtulnoorlibrary@gmail.com";
export const LIBRARY_EMAIL_URL = `mailto:${LIBRARY_EMAIL}`;

/**
 * When the reading room is open. Shown to the public, so it is a real answer.
 *
 * "12:00 AM" is midnight, not noon: the room opens at 7 in the morning and
 * closes at the end of the day. Written in full rather than as "12 PM" so the
 * close time cannot be misread as midday.
 */
export const LIBRARY_HOURS = "7:00 AM – 12:00 AM";
export const LIBRARY_HOURS_DAYS = "Open every day";

/**
 * Membership fees, in rupees per month.
 *
 * `locker` is not a separate plan so much as the same seat with storage, so it
 * is priced as an addition to the base fee rather than as its own tier.
 */
export const LIBRARY_FEES = {
  /** A seat, to read and study at. */
  seat: 700,
  /** A seat with storage, so books can stay overnight. */
  seatWithLocker: 800,
} as const;

/**
 * Pay three months up front and the fourth is free.
 *
 * Worth stating plainly on the page, because a member who is told "one month
 * free" and then billed four months is right to be annoyed.
 */
export const LIBRARY_PREPAID_OFFER = {
  paidMonths: 3,
  freeMonths: 1,
  totalMonths: 4,
} as const;

/**
 * What the prepaid offer costs for each plan, worked out rather than written
 * by hand so a change to the monthly fee cannot leave the offer stale.
 */
export const LIBRARY_PREPAID_PRICES = {
  seat: LIBRARY_FEES.seat * LIBRARY_PREPAID_OFFER.paidMonths,
  seatWithLocker: LIBRARY_FEES.seatWithLocker * LIBRARY_PREPAID_OFFER.paidMonths,
} as const;

/**
 * What the same four months would cost at the full monthly rate, for the
 * struck-through "before" price beside the offer.
 */
export const LIBRARY_PREPAID_FULL_PRICES = {
  seat: LIBRARY_FEES.seat * LIBRARY_PREPAID_OFFER.totalMonths,
  seatWithLocker: LIBRARY_FEES.seatWithLocker * LIBRARY_PREPAID_OFFER.totalMonths,
} as const;

/**
 * The default monthly fee for one seat, from its locker flag.
 *
 * Used whenever a seat is given to a member — joining, approving an
 * application, assigning or changing a seat — so the fee always follows the
 * desk they actually sit at instead of a hard-coded 700.
 */
export function monthlyFeeForSeat(hasLocker: boolean): number {
  return hasLocker ? LIBRARY_FEES.seatWithLocker : LIBRARY_FEES.seat;
}

/**
 * What the 3 + 1 offer costs up front for that seat: 2100 without a locker,
 * 2400 with one. This is the amount recorded in the first payment row.
 */
export function prepaidPriceForSeat(hasLocker: boolean): number {
  return hasLocker ? LIBRARY_PREPAID_PRICES.seatWithLocker : LIBRARY_PREPAID_PRICES.seat;
}

export const MEMBER_ID_PREFIX = "ATN";
export const PAYMENT_ID_PREFIX = "PAY";

/**
 * The single seat list. Numbers are stored as plain strings with no padding:
 * 1-22 are plain seats and 23-44 come with a locker.
 */
export const SEAT_COUNT = 44;
export const PLAIN_SEAT_COUNT = 22;
export const LOCKER_SEAT_START = PLAIN_SEAT_COUNT + 1;

/** Locker status follows the seat number; staff never toggle it per seat. */
export function seatHasLocker(seatNumber: string | number): boolean {
  const value = Number(seatNumber);
  return Number.isInteger(value) && value >= LOCKER_SEAT_START;
}

export const DEFAULT_MONTHLY_FEE = "700";

/**
 * The rules shown on the join form, directly above the "I agree" tick. Share
 * the wording with the printed board / the old Google Form so the two never
 * drift apart. To change a rule, edit the text here and push.
 */
export const LIBRARY_RULES = [
  "I will maintain silence inside the library at all times.",
  "I will show respect and courtesy to all fellow learners and avoid any behavior that may cause disturbance, discomfort, or harassment.",
  "I will not litter, stand unnecessarily, or form groups in or around the library premises.",
  "I will respect the privacy and personal space of all learners.",
  "I understand that the library and its premises are monitored by CCTV for safety and security.",
  "I will use the library Wi-Fi only for academic and research purposes. Accessing social media, streaming, gaming, or inappropriate content is strictly prohibited.",
  "I will not share my Wi-Fi credentials with others.",
  "I will take proper care of library property (tables, chairs, equipment, internet facilities) and return everything to its proper place before leaving.",
  "Smoking, drinking, or creating any disturbance inside or near the library premises is strictly prohibited.",
  "I understand that library membership is non-transferable and the membership fee is non-refundable.",
  "I accept that serious or repeated violations of these rules may be reported to authorities and may result in suspension or cancellation of membership.",
  "I understand that the membership fee must be paid in advance at the beginning of the membership period.",
] as const;

/**
 * The fixed options on the public join form for "What are you currently
 * preparing for?". "Other" is special-cased so the applicant can name their own
 * preparation, which is stored separately.
 */
export const PREPARATION_OPTIONS = [
  "UPSC (Civil Services)",
  "State PSC",
  "SSC / Group C",
  "Banking (IBPS / SBI)",
  "Railways / Defence",
  "NEET / Medical",
  "JEE / Engineering",
  "GATE / Post-graduate",
  "School / College studies",
  "Other",
] as const;

/** How many applications one IP may submit in a day, and the window (in days)
 *  that a mobile or Aadhaar number stays tied to an open application. */
export const APPLICATION_RATE_LIMIT = { perIpPerDay: 5, duplicateWindowDays: 30 } as const;

/**
 * What the public join form accepts for an Aadhaar scan, and the largest one.
 *
 * The size cap is enforced in the browser as well as on the server. That is not
 * belt-and-braces for its own sake: Vercel refuses any serverless request whose
 * body is over roughly 4.5 MB with a bare 413 before the app runs, so a photo
 * larger than that never reaches the server-side check and the applicant only
 * sees the generic error page. Turning the file away in the browser, well under
 * that ceiling, is what keeps an oversized photo a readable message instead of a
 * broken form.
 */
export const AADHAAR_EXTENSIONS = ["jpg", "jpeg", "png", "pdf"] as const;
export const AADHAAR_MAX_BYTES = 3 * 1024 * 1024;
export const AADHAAR_MAX_MB = AADHAAR_MAX_BYTES / 1024 / 1024;
/**
 * One picker accepts either a single scan or two when the card is split across
 * files. Two files at the size cap stay under the 12 MB Server Action limit.
 */
export const AADHAAR_MAX_FILES = 2;

/**
 * The fixed topics on the public help & support form. "Something else" is
 * deliberately last: it is the catch-all for anything that does not fit the
 * three named reasons, so a visitor never has to guess which box to tick.
 */
export const SUPPORT_TOPICS = [
  "A question about joining",
  "A problem with the website",
  "A question about my fee or seat",
  "Something else",
] as const;

export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

/** How many support messages one IP may send in a day. Generous for a person,
 *  tight for a script. */
export const SUPPORT_RATE_LIMIT = { perIpPerDay: 5 } as const;

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const MONTH_OPTIONS = MONTH_NAMES.map((name, index) => ({
  value: `${String(index + 1).padStart(2, "0")}`,
  label: name,
}));

export const memberStatusLabels: Record<MemberStatus, string> = {
  ACTIVE: "Active",
  LEFT: "Left",
};

export const seatStatusLabels: Record<SeatStatus, string> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
};

export const paymentModeLabels: Record<PaymentMode, string> = {
  CASH: "Cash",
  ONLINE: "Online",
  OFFER: "Offer / Discount",
};

export const paymentStatusLabels: Record<PaymentStatus, string> = {
  PAID: "Paid",
  PENDING: "Pending",
  WAIVED: "Waived",
  NOT_APPLICABLE: "Not applicable",
  ON_HOLD: "On hold",
};

/** Short descriptions shown in the UI so the extra states are self explanatory. */
export const paymentStatusHelp: Record<PaymentStatus, string> = {
  PAID: "Money received for this month.",
  PENDING: "Due for this month, not received yet.",
  WAIVED: "Given as a free month or discount.",
  NOT_APPLICABLE: "Member had not joined yet, so no fee applies.",
  ON_HOLD: "Member was away this month, payment held.",
};

/**
 * The sidebar links, each mapped to the area it opens. The dashboard is open to
 * anyone signed in; every other link needs one of its permissions, so a role
 * that is not granted an area does not see it here (and cannot open it by URL
 * either). A link may list more than one permission when the area is opened by
 * several: Payments is opened by the permission that records payments and by
 * the read-only one.
 */
export const NAV_ITEMS: { href: string; label: string; permissions: PermissionKey[] | null }[] = [
  { href: "/dashboard", label: "Dashboard", permissions: null },
  { href: "/members", label: "Members", permissions: ["MEMBERS"] },
  { href: "/applications", label: "Applications", permissions: ["APPLICATIONS"] },
  { href: "/payments", label: "Payments", permissions: ["PAYMENTS", "PAYMENTS_VIEW"] },
  { href: "/reminders", label: "Reminders", permissions: ["REMINDERS"] },
  { href: "/seats", label: "Seats", permissions: ["SEATS"] },
  { href: "/expenses", label: "Expenses", permissions: ["EXPENSES"] },
  { href: "/users", label: "Users", permissions: ["USERS"] },
  { href: "/member-activity", label: "Member Activity", permissions: ["MEMBER_ACTIVITY"] },
];

/**
 * The tabs shown under the Payments heading.
 *
 * The payments area does a few different jobs — looking at what was collected
 * and the rare housekeeping tasks (the standard fee, generating pending rows) —
 * and cramming them all onto one screen was overwhelming. Each tab is now its
 * own page. "Collect" is the href that also matches the list in the sidebar so
 * the tab strip can live outside /payments.
 *
 * Reminders are deliberately absent: "who still owes a month" is its own
 * sidebar page (/reminders), not a Payments tab, so it is not duplicated here.
 */
export const PAYMENT_TABS: {
  href: string;
  label: string;
  description: string;
  permissions: PermissionKey[];
}[] = [
  {
    href: "/payments",
    label: "Collect",
    description: "Every record and what came in",
    permissions: ["PAYMENTS", "PAYMENTS_VIEW"],
  },
  { href: "/payments/settings", label: "Settings", description: "Standard fee and pending rows", permissions: ["SETTINGS"] },
];

/**
 * How far the selectable month window reaches either side of the data. The
 * forward padding is what lets a month be recorded or viewed before it arrives,
 * and the backward padding keeps older months reachable after archiving.
 */
export const MONTH_PAD_BACK = 12;
/**
 * Three years ahead. This is deliberately generous: fees are collected in
 * advance, so the picker must reach well past next month, and it must keep
 * working as the current month moves on without anyone editing this file.
 */
export const MONTH_PAD_FORWARD = 36;

/**
 * Forward padding for the month *filters* on the dashboard and payments pages,
 * as opposed to the pickers that record a payment.
 *
 * The two want different things. A filter is for looking at months that have
 * records, so it adds only a few months ahead of the data, while recording is
 * the opposite: a fee for next month has to be enterable before that month
 * arrives, so the forms keep the full `MONTH_PAD_FORWARD`.
 *
 * Neither is what stops the filters running out of years, though. That is
 * `MONTH_PICKER_THROUGH` below, which every picker honours. Recording a payment
 * beyond that still extends the range, because the window is derived from the
 * data rather than stored.
 */
export const MONTH_FILTER_PAD_FORWARD = 3;

/**
 * The last month the month pickers offer, whatever the data says.
 *
 * Fees are collected in advance, so looking at a month that has no records yet is
 * ordinary rather than a mistake. Without a floor like this the year strip only
 * ever reached a year or so past the last payment, which is not far enough to
 * check a coming year's fees. The stepper makes a long range cheap to move
 * through: the years are buttons, so a longer range costs nothing to browse.
 *
 * This is a floor, not a ceiling. A payment recorded past it extends the range,
 * so the pickers keep working once 2030 is behind us.
 */
export const MONTH_PICKER_THROUGH = "2030-12";

/** Upper bound on the size of a month list, so bad data cannot build a huge one. */
export const MAX_MONTH_WINDOW = 360;

/** Shape of a form date. The calendar check happens in the validators. */
export const INPUT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Matches a `YYYY-MM` month key with a real month number. */
export const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Ways the member list can be ordered. The first entry is the default. */
export const MEMBER_SORTS = [
  { value: "oldest", label: "Join date, oldest first" },
  { value: "newest", label: "Join date, newest first" },
  { value: "status-name", label: "Active first, then name A-Z" },
  { value: "name-asc", label: "Name (A-Z)" },
  { value: "name-desc", label: "Name (Z-A)" },
  { value: "seat", label: "Seat number" },
  { value: "member-id", label: "Member ID" },
  { value: "recently-updated", label: "Recently updated" },
] as const;

export type MemberSort = (typeof MEMBER_SORTS)[number]["value"];

export const DEFAULT_MEMBER_SORT: MemberSort = "oldest";

export function isMemberSort(value: string | undefined): value is MemberSort {
  return MEMBER_SORTS.some((option) => option.value === value);
}

export const PAGE_SIZE = 12;

/**
 * Classes for a table header cell that stays put while a long list is scrolled.
 *
 * Two details matter here. The background has to be opaque (`bg-muted`, not
 * `bg-muted/50`) or the rows show through it as they pass underneath. And the
 * offset is `top-14` on small screens because the app has a 56px top bar there,
 * which would otherwise sit on top of the header; from `lg` up there is no top
 * bar, so the header can park at `top-0`.
 *
 * By default the page is the scroll container. If a list is deliberately given
 * its own `overflow-auto` box (the members table does this to keep the page
 * still), add `top-0` at the call site: the header then sticks to that box,
 * and the `top-14` offset would leave a gap under its top edge.
 */
export const STICKY_HEADER_CELL =
  "sticky top-14 z-10 rounded-t-xl border-b border-border bg-muted px-3 py-2.5 text-left font-medium first:rounded-tl-xl last:rounded-tr-xl lg:top-0";
