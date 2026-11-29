import test from "node:test";
import assert from "node:assert/strict";
import { selectedAadhaarFiles } from "./aadhaar-upload";
import { AADHAAR_MAX_BYTES } from "./constants";

function scan(name: string, bytes = 1) {
  return new File([new Uint8Array(bytes)], name, { type: "image/jpeg" });
}

function formWith(...files: File[]) {
  const formData = new FormData();
  for (const file of files) formData.append("aadhaarScans", file);
  return formData;
}

test("one scan is enough", () => {
  const selection = selectedAadhaarFiles(formWith(scan("card.jpg")));
  assert.equal(selection.ok, true);
  if (selection.ok) assert.deepEqual(selection.files.map((file) => file.name), ["card.jpg"]);
});

test("two scans can arrive in one selection", () => {
  const selection = selectedAadhaarFiles(formWith(scan("one.jpg"), scan("two.png")));
  assert.equal(selection.ok, true);
  if (selection.ok) {
    assert.deepEqual(selection.files.map((file) => file.name), ["one.jpg", "two.png"]);
  }
});

test("a third scan is refused", () => {
  const selection = selectedAadhaarFiles(
    formWith(scan("one.jpg"), scan("two.jpg"), scan("three.jpg")),
  );
  assert.equal(selection.ok, false);
  if (!selection.ok) assert.match(selection.message, /at most 2/);
});

test("an empty selection is refused", () => {
  const selection = selectedAadhaarFiles(formWith());
  assert.equal(selection.ok, false);
  if (!selection.ok) assert.match(selection.message, /attach a scan/);
});

test("an oversized scan is refused", () => {
  const selection = selectedAadhaarFiles(formWith(scan("big.jpg", AADHAAR_MAX_BYTES + 1)));
  assert.equal(selection.ok, false);
  if (!selection.ok) assert.match(selection.message, /under 3 MB/);
});

test("text and empty entries do not count as scans", () => {
  const formData = formWith(scan("card.jpg"));
  formData.append("aadhaarScans", "not a file");
  formData.append("aadhaarScans", new File([], "empty.jpg"));
  const selection = selectedAadhaarFiles(formData);
  assert.equal(selection.ok, true);
  if (selection.ok) assert.equal(selection.files.length, 1);
});
