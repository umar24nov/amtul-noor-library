"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { AlertCircle, Upload } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { SubmitButton } from "@/components/submit-button";
import { SeatMap } from "@/components/seat-map";
import { submitApplicationAction } from "@/app/join/actions";
import { IDLE_STATE, type ActionState } from "@/lib/action-result";
import {
  APPLICATION_DRAFT_KEY,
  EMPTY_APPLICATION_DRAFT,
  readApplicationDraft,
  serializeApplicationDraft,
  type ApplicationDraft,
} from "@/lib/application-draft";
import {
  AADHAAR_MAX_BYTES,
  AADHAAR_MAX_FILES,
  AADHAAR_MAX_MB,
  LIBRARY_FEES,
  LIBRARY_RULES,
} from "@/lib/constants";
import { SEAT_LAYOUTS, type SeatLayoutKey } from "@/lib/seat-layouts";

/** One decimal place is enough to tell a 2 MB photo from a 9 MB one. */
function fileSizeMb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1);
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-xs text-destructive">{message}</p>;
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-sm font-semibold tracking-tight text-foreground">{children}</h2>
  );
}

const inputClass =
  "h-11 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20";

/** Friendly names for the fields a validation error can point at, so the error
 *  summary reads like a sentence instead of a key. */
const FIELD_LABELS: Record<string, string> = {
  name: "Full name",
  mobile: "Mobile number",
  email: "Email address",
  address: "Address",
  guardianName: "Father / Guardian name",
  guardianMobile: "Father / Guardian contact",
  aadhaarNumber: "Aadhaar number",
  preparingFor: "What you are preparing for",
  joiningDate: "Date of joining",
  seatId: "Seat",
  agreed: "Rules agreement",
  aadhaarScans: "Aadhaar upload",
};

export type SeatOption = {
  id: number;
  seatNumber: string;
  available: boolean;
  hasLocker: boolean;
};

/** The two tick boxes above the picker. Neither ticked means "show both". */
type SeatType = "all" | "non-locker" | "locker";

const SEAT_GROUPS: { key: SeatLayoutKey; type: Exclude<SeatType, "all"> }[] = [
  { key: "plain", type: "non-locker" },
  { key: "locker", type: "locker" },
];

function seatMatchesType(seat: SeatOption, type: SeatType): boolean {
  return type === "all" || (type === "locker" ? seat.hasLocker : !seat.hasLocker);
}

export function ApplicationForm({
  className,
  seats = [],
  defaultSeatNumber = null,
}: {
  className?: string;
  seats?: SeatOption[];
  /** Pre-filled when the applicant arrived by tapping a seat on the landing map. */
  defaultSeatNumber?: number | null;
}) {
  const [formRevision, setFormRevision] = useState(0);
  // React settles the action by resetting the form. Bumping a revision when it
  // finishes lets controlled controls mount again with the saved draft values,
  // instead of relying on an effect to push state into the DOM.
  const submitAction = useCallback(async (previous: ActionState, formData: FormData) => {
    const result = await submitApplicationAction(previous, formData);
    setFormRevision((revision) => revision + 1);
    return result;
  }, []);
  const [state, formAction] = useActionState(submitAction, IDLE_STATE);
  const id = useId();
  const [draft, setDraft] = useState<ApplicationDraft>({ ...EMPTY_APPLICATION_DRAFT });
  const [draftRestored, setDraftRestored] = useState(false);
  const restoredRef = useRef(false);
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [aadhaarFileNames, setAadhaarFileNames] = useState<string[]>([]);
  const [aadhaarFileError, setAadhaarFileError] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const initialSeat =
    defaultSeatNumber != null
      ? seats.find(
          (seat) => Number(seat.seatNumber) === defaultSeatNumber && seat.available,
        )
      : undefined;

  const selectedSeat = seats.find((seat) => String(seat.id) === draft.seatId);

  // True when the applicant reached the form by tapping a seat on the landing
  // page, so the seat section can acknowledge the choice already carried over.
  const arrivedWithSeat = Boolean(initialSeat);

  // Flattened field errors for the error summary, with the seat and rules
  // problems spelled out because those controls carry no visible input of their
  // own to highlight.
  const fieldErrorList = Object.entries(state.fieldErrors ?? {}).map(
    ([key, message]) => ({ key, label: FIELD_LABELS[key] ?? key, message }),
  );
  const seatError = Boolean(state.fieldErrors?.seatId);

  function updateDraft<K extends keyof ApplicationDraft>(
    field: K,
    value: ApplicationDraft[K],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function chooseSeat(seat: SeatOption) {
    if (!seat.available || !matchesType(seat)) return;
    const seatKey = String(seat.id);
    if (draft.seatId === seatKey) {
      updateDraft("seatId", "");
      return;
    }
    updateDraft("seatId", seatKey);
  }

  // Tick the same box again to clear it and show both groups.
  function chooseSeatType(next: Exclude<SeatType, "all">) {
    const chosen: SeatType = draft.seatType === next ? "all" : next;
    updateDraft("seatType", chosen);
    if (selectedSeat && !seatMatchesType(selectedSeat, chosen)) updateDraft("seatId", "");
  }

  function matchesType(seat: SeatOption) {
    return seatMatchesType(seat, draft.seatType);
  }

  function handleSubmit() {
    setSubmitAttempted(true);
    // React resets the file input when the action finishes. Do not leave the
    // old file names on screen as if they were still attached.
    setAadhaarFileNames([]);
  }

  useEffect(() => {
    if (state.status === "success") {
      try {
        localStorage.removeItem(APPLICATION_DRAFT_KEY);
      } catch {
        // Storage can be disabled; the application itself still succeeded.
      }
      if (state.message) toast.success(state.message);
    }
    if (state.status === "error" && state.message) toast.error(state.message);
  }, [state]);

  // Restore once after mount. A saved seat is checked against the live seat list
  // so a draft cannot carry someone into an error on a seat that is now taken.
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;

    let saved = { ...EMPTY_APPLICATION_DRAFT };
    try {
      saved = readApplicationDraft(localStorage.getItem(APPLICATION_DRAFT_KEY));
    } catch {
      // Storage can be unavailable; an empty draft is still safe.
    }

    const linkedSeat =
      defaultSeatNumber != null
        ? seats.find(
            (seat) => Number(seat.seatNumber) === defaultSeatNumber && seat.available,
          )
        : undefined;
    // A seat tapped on the landing page is a deliberate choice, so it wins over
    // an older saved seat.
    if (linkedSeat) saved = { ...saved, seatId: String(linkedSeat.id), seatType: "all" };

    if (
      saved.seatId &&
      !seats.some((seat) => String(seat.id) === saved.seatId && seat.available)
    ) {
      saved = { ...saved, seatId: "" };
      toast.error("Your previously selected seat is no longer free. Please choose another.");
    }

    setDraft(saved);
    setDraftRestored(true);
  }, [defaultSeatNumber, seats]);

  // Save non-sensitive fields as the applicant types. Aadhaar details are kept
  // only in memory and are never written to browser storage.
  useEffect(() => {
    if (!draftRestored || state.status === "success") return;
    try {
      localStorage.setItem(APPLICATION_DRAFT_KEY, serializeApplicationDraft(draft));
    } catch {
      // A full or blocked storage must not stop the application.
    }
  }, [draft, draftRestored, state.status]);

  // A failed submit should not leave the applicant hunting for the problem: pull
  // the first offending control into view and focus it. Fields with no real
  // input (the seat, the rules checkbox) are targeted through their section.
  useEffect(() => {
    if (state.status !== "error") return;
    const target =
      document.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      document.getElementById("seat");
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    if (typeof target.focus === "function" && target.tabIndex >= 0) target.focus();
  }, [state]);

  // The form is intentionally never shown again after a successful submit, so a
  // duplicate tap cannot create a second application.
  if (state.status === "success") {
    return (
      <Card className={cn("mt-8", className)}>
        <CardContent className="grid place-items-center gap-2 py-12 text-center">
          <p className="font-medium text-lg">Application received</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Thank you for applying to join the library. The owner reviews every
            application and will get back to you on your mobile number.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <form
      action={formAction}
      onSubmit={handleSubmit}
      className={cn("grid gap-6", className)}
      noValidate
    >
      {/* Honeypot: hidden from people and browsers, filled only by bots. */}
      <input
        type="text"
        name="companyWebsite"
        tabIndex={-1}
        autoComplete="off"
        className="hidden"
        aria-hidden="true"
      />

      {state.status === "error" && state.message && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <p className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{state.message}</span>
          </p>
          {fieldErrorList.length > 0 && (
            <ul className="mt-2 grid list-disc gap-1 pl-8">
              {fieldErrorList.map((item) => (
                <li key={item.key}>
                  <span className="font-medium">{item.label}:</span> {item.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* The chosen seat, kept at the top so someone who arrived by tapping a
          seat on the map can see it was carried over rather than having to
          scroll to the seat section to check. */}
      {seats.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Your seat
            </p>
            <p
              className={cn(
                "mt-0.5 font-medium",
                selectedSeat ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {selectedSeat
                ? `Seat ${Number(selectedSeat.seatNumber)}`
                : "No seat chosen yet"}
            </p>
          </div>
          <a
            href="#seat"
            className="text-sm font-medium text-foreground underline underline-offset-4"
          >
            {selectedSeat ? "Change seat" : "Choose a seat"}
          </a>
        </div>
      )}

      <Card>
        <CardContent className="grid gap-4">
          <SectionTitle>About you</SectionTitle>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`}>
              Full name <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-name`}
              name="name"
              value={draft.name}
              onChange={(event) => updateDraft("name", event.target.value)}
              autoComplete="name"
              required
              aria-invalid={Boolean(state.fieldErrors?.name)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.name} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-mobile`}>
              Mobile number <span className="text-destructive">*</span>
            </Label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm font-medium text-muted-foreground">
                +91
              </span>
              <Input
                id={`${id}-mobile`}
                name="mobile"
                type="tel"
                value={draft.mobile}
                onChange={(event) => updateDraft("mobile", event.target.value)}
                inputMode="numeric"
                placeholder="10-digit number"
                autoComplete="tel"
                required
                maxLength={10}
                pattern="[6-9][0-9]{9}"
                aria-invalid={Boolean(state.fieldErrors?.mobile)}
                className={cn(inputClass, "pl-12")}
              />
            </div>
            <FieldError message={state.fieldErrors?.mobile} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-email`}>
              Email address <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-email`}
              name="email"
              type="email"
              value={draft.email}
              onChange={(event) => updateDraft("email", event.target.value)}
              autoComplete="email"
              required
              placeholder="name@example.com"
              aria-invalid={Boolean(state.fieldErrors?.email)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.email} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-address`}>
              Address <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id={`${id}-address`}
              name="address"
              rows={2}
              value={draft.address}
              onChange={(event) => updateDraft("address", event.target.value)}
              required
              placeholder="Street, area, city"
              autoComplete="street-address"
              aria-invalid={Boolean(state.fieldErrors?.address)}
              className="min-h-none resize-y"
            />
            <FieldError message={state.fieldErrors?.address} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <SectionTitle>Guardian details</SectionTitle>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-guardianName`}>
              Father / Guardian name <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-guardianName`}
              name="guardianName"
              value={draft.guardianName}
              onChange={(event) => updateDraft("guardianName", event.target.value)}
              autoComplete="family-name"
              required
              aria-invalid={Boolean(state.fieldErrors?.guardianName)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.guardianName} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-guardianMobile`}>Father / Guardian contact</Label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm font-medium text-muted-foreground">
                +91
              </span>
              <Input
                id={`${id}-guardianMobile`}
                name="guardianMobile"
                type="tel"
                value={draft.guardianMobile}
                onChange={(event) => updateDraft("guardianMobile", event.target.value)}
                inputMode="numeric"
                placeholder="10-digit number"
                maxLength={10}
                pattern="[6-9][0-9]{9}"
                aria-invalid={Boolean(state.fieldErrors?.guardianMobile)}
                className={cn(inputClass, "pl-12")}
              />
            </div>
            <FieldError message={state.fieldErrors?.guardianMobile} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <SectionTitle>Study details</SectionTitle>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-preparingFor`}>
              What are you currently preparing for?{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-preparingFor`}
              name="preparingFor"
              value={draft.preparingFor}
              onChange={(event) => updateDraft("preparingFor", event.target.value)}
              required
              aria-invalid={Boolean(state.fieldErrors?.preparingFor)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.preparingFor} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-joiningDate`}>
              Date of joining <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-joiningDate`}
              name="joiningDate"
              type="date"
              value={draft.joiningDate}
              onChange={(event) => updateDraft("joiningDate", event.target.value)}
              required
              aria-invalid={Boolean(state.fieldErrors?.joiningDate)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.joiningDate} />
          </div>

          <div
            id="seat"
            className={cn(
              "grid scroll-mt-24 gap-3 border-t border-border pt-4",
              seatError && "rounded-lg bg-destructive/5 px-3 pb-3 ring-1 ring-destructive/30",
            )}
          >
            <div className="grid gap-1">
              <SectionTitle>
                {arrivedWithSeat ? "You have already selected a seat" : "Choose your seat"}
              </SectionTitle>
              <p className="text-xs text-muted-foreground">
                {arrivedWithSeat
                  ? "We carried over the seat you tapped. You can pick a different free seat on the map if you change your mind."
                  : "Tap a free seat on the map. Only seats that are free right now can be chosen; the owner confirms your seat when your application is approved."}
              </p>
              {seatError && (
                <FieldError message={state.fieldErrors?.seatId ?? "Please choose a seat"} />
              )}
            </div>

            {seats.length > 0 && (
              <div className="grid gap-2 rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.seatType === "non-locker"}
                      onChange={() => chooseSeatType("non-locker")}
                      className="size-4 rounded border-input accent-primary"
                    />
                    Non locker seat · ₹{LIBRARY_FEES.seat}/month
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.seatType === "locker"}
                      onChange={() => chooseSeatType("locker")}
                      className="size-4 rounded border-input accent-primary"
                    />
                    Seat with locker · ₹{LIBRARY_FEES.seatWithLocker}/month
                  </label>
                </div>
              </div>
            )}

            {seats.length === 0 ? (
              <p className="text-xs text-destructive">
                No seats are free right now. Please contact the library before
                applying.
              </p>
            ) : (
              <>
                <input type="hidden" name="seatId" value={draft.seatId} />
                <input
                  type="hidden"
                  name="seatType"
                  value={draft.seatType === "all" ? "" : draft.seatType}
                />

                <div className="flex w-full items-center justify-center">
                  <p
                    className={cn(
                      "text-sm font-medium text-center",
                      selectedSeat ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {selectedSeat
                      ? `Seat ${Number(selectedSeat.seatNumber)}`
                      : "No seat chosen yet — tap a free seat."}
                  </p>
                </div>

                <div className="grid gap-6 xl:grid-cols-2">
                  {SEAT_GROUPS.filter(
                    (group) => draft.seatType === "all" || draft.seatType === group.type,
                  ).map((group) => {
                    const layout = SEAT_LAYOUTS[group.key];
                    const groupSeats = seats.filter(
                      (seat) => seat.hasLocker === (group.key === "locker"),
                    );
                    if (groupSeats.length === 0) return null;
                    const open = groupSeats.filter((seat) => seat.available).length;

                    return (
                      <div
                        key={group.key}
                        className="flex flex-col rounded-xl border border-border bg-card p-3"
                      >
                        <p className="text-center text-sm text-muted-foreground">
                          {open} free of {groupSeats.length}
                        </p>
                        <SeatMap
                          layout={layout}
                          seats={groupSeats.map((seat) => ({
                            number: Number(seat.seatNumber),
                            status: seat.available ? "AVAILABLE" : "OCCUPIED",
                          }))}
                          selectedNumber={
                            selectedSeat?.hasLocker === (group.key === "locker")
                              ? Number(selectedSeat.seatNumber)
                              : null
                          }
                          onSelectSeat={(number) => {
                            const seat = groupSeats.find(
                              (candidate) => Number(candidate.seatNumber) === number,
                            );
                            if (!seat) return;
                            if (!seat.available) {
                              toast.error("This seat is already booked.");
                              return;
                            }
                            chooseSeat(seat);
                          }}
                          ariaLabel={`${layout.label}. Tap a free seat to choose it.`}
                          className="mx-auto mt-3 max-w-lg"
                        />
                      </div>
                    );
                  })}
                </div>

                <ul className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                  <li className="flex items-center gap-1.5">
                    <span className="size-3 rounded-sm border border-emerald-600/40 bg-emerald-500" />
                    Free
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="size-3 rounded-sm border border-blue-700/40 bg-blue-600" />
                    Your pick
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="size-3 rounded-sm border border-border bg-muted-foreground/40" />
                    Taken
                  </li>
                </ul>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <SectionTitle>Identity verification</SectionTitle>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-aadhaarNumber`}>
              Aadhaar number <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${id}-aadhaarNumber`}
              name="aadhaarNumber"
              value={aadhaarNumber}
              onChange={(event) => setAadhaarNumber(event.target.value)}
              inputMode="numeric"
              placeholder="12 digit Aadhaar number"
              maxLength={14}
              aria-invalid={Boolean(state.fieldErrors?.aadhaarNumber)}
              className={inputClass}
            />
            <FieldError message={state.fieldErrors?.aadhaarNumber} />
            <p className="text-xs text-muted-foreground">
              For privacy, this number is not saved in your browser.
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-aadhaarScans`}>
              Upload Aadhaar <span className="text-destructive">*</span>
            </Label>
            <div
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg border border-input px-3 py-2 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
                (state.fieldErrors?.aadhaarScans || aadhaarFileError) &&
                  "border-destructive ring-3 ring-destructive/20",
              )}
            >
              <label
                htmlFor={`${id}-aadhaarScans`}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-foreground px-4 text-sm font-medium text-background transition-colors hover:bg-foreground/90"
              >
                <Upload className="size-3.5" aria-hidden="true" />
                Choose files
              </label>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {aadhaarFileNames.length > 0
                  ? aadhaarFileNames.join(", ")
                  : "No file chosen"}
              </span>
              <input
                id={`${id}-aadhaarScans`}
                name="aadhaarScans"
                type="file"
                multiple
                required
                accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                aria-invalid={Boolean(state.fieldErrors?.aadhaarScans || aadhaarFileError)}
                className="sr-only"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  if (files.length > AADHAAR_MAX_FILES) {
                    // Clear the whole selection: a partial set would hide which
                    // files the applicant meant to send.
                    event.target.value = "";
                    setAadhaarFileNames([]);
                    const message = `Please select at most ${AADHAAR_MAX_FILES} files.`;
                    setAadhaarFileError(message);
                    toast.error(message);
                    return;
                  }
                  const oversized = files.find((file) => file.size > AADHAAR_MAX_BYTES);
                  if (oversized) {
                    // Vercel rejects a request body over ~4.5 MB with a bare 413
                    // before the app runs, which reaches the browser only as a
                    // generic error page. Catch the oversized photo here, while
                    // there is still a real message to show, and drop the whole
                    // selection so it can never be uploaded.
                    event.target.value = "";
                    setAadhaarFileNames([]);
                    const message = `That file is ${fileSizeMb(oversized.size)} MB. Please choose files under ${AADHAAR_MAX_MB} MB.`;
                    setAadhaarFileError(message);
                    toast.error(message);
                    return;
                  }
                  setAadhaarFileNames(files.map((file) => file.name));
                  setAadhaarFileError("");
                }}
              />
            </div>
            <FieldError message={state.fieldErrors?.aadhaarScans ?? aadhaarFileError} />
            <p className="text-xs text-muted-foreground">
              JPG, PNG or PDF, up to {AADHAAR_MAX_MB} MB each. Select one file, or two if
              your card is in two parts. Your scan is only seen by the owner.
            </p>
            {submitAttempted && state.status === "error" && aadhaarFileNames.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Your other details are saved. Browsers clear the files after a failed
                attempt, so please choose the Aadhaar scan again.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <SectionTitle>Library rules and regulations</SectionTitle>
          <ol className="grid list-decimal gap-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            {LIBRARY_RULES.map((rule) => (
              <li key={rule} className="pl-1 marker:font-medium marker:text-foreground">
                {rule}
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted-foreground">
            Please fill this form carefully. By submitting this form, you agree to
            follow the library rules and regulations.
          </p>

          <label className="flex items-start gap-3 text-sm" htmlFor={`${id}-agreed`}>
            <input
              key={`agreed-${formRevision}`}
              id={`${id}-agreed`}
              type="checkbox"
              name="agreed"
              value="1"
              checked={draft.agreed}
              onChange={(event) => updateDraft("agreed", event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-foreground"
              aria-invalid={Boolean(state.fieldErrors?.agreed)}
            />
            <span>
              I have read, understood, and agree to abide by the above rules and
              regulations.
            </span>
          </label>
          <FieldError message={state.fieldErrors?.agreed} />

          <SubmitButton pendingLabel="Submitting...">Submit application</SubmitButton>
        </CardContent>
      </Card>
    </form>
  );
}