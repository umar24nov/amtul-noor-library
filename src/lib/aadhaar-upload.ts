import { AADHAAR_MAX_BYTES, AADHAAR_MAX_FILES, AADHAAR_MAX_MB } from "./constants";

export type AadhaarFileSelection =
  | { ok: true; files: File[] }
  | { ok: false; message: string; fieldMessage: string };

/**
 * The join form offers one picker for one or two Aadhaar files. This is the
 * server-side half of that rule: a hand-made POST must not send a third file,
 * an empty selection or an oversized one past the browser check.
 */
export function selectedAadhaarFiles(formData: FormData): AadhaarFileSelection {
  const files = formData
    .getAll("aadhaarScans")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length === 0) {
    return {
      ok: false,
      message: "Please attach a scan of your Aadhaar card.",
      fieldMessage: "Upload your Aadhaar card",
    };
  }
  if (files.length > AADHAAR_MAX_FILES) {
    const message = `Select at most ${AADHAAR_MAX_FILES} Aadhaar files.`;
    return { ok: false, message, fieldMessage: `Select up to ${AADHAAR_MAX_FILES} files` };
  }
  if (files.some((file) => file.size > AADHAAR_MAX_BYTES)) {
    const message = `Each scan must be under ${AADHAAR_MAX_MB} MB.`;
    return { ok: false, message, fieldMessage: message };
  }
  return { ok: true, files };
}
