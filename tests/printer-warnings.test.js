import test from "node:test";
import assert from "node:assert/strict";
import { printerWarnings } from "../src/utils/printerWarnings.js";

const epson = { name: "EPSON L8050 Series", isOffline: false, statusCode: "ready", profiles: [{ label: "4R" }] };

test("an idle printer the kiosk uses warns the admin when it goes offline", () => {
  const status = { alert: null, printers: [{ ...epson, isOffline: true, statusCode: "offline" }], supplies: { paper: [] } };
  const [w] = printerWarnings(status);
  assert.equal(w.level, "empty");
  assert.match(w.message, /EPSON L8050 Series.*4R.*offline/);
});

test("no warning for ready printers, printers without a profile, or the printer already in the main alert", () => {
  assert.deepEqual(printerWarnings({ printers: [epson], supplies: { paper: [] } }), []);
  assert.deepEqual(printerWarnings({ printers: [{ name: "PDF", isOffline: true, profiles: [] }], supplies: { paper: [] } }), []);
  const alerted = { alert: { printerName: epson.name }, printers: [{ ...epson, isOffline: true }], supplies: { paper: [] } };
  assert.deepEqual(printerWarnings(alerted), []);
});

test("a profile whose printer is not on this computer is reported once per printer", () => {
  const status = {
    printers: [epson],
    supplies: { paper: [
      { label: "4R", printerName: "EPSON L8050 Series" },
      { label: "Strip", printerName: "EPSON_L8050_Series" }, // macOS queue name copied from a Mac
      { label: "Struk", printerName: "EPSON_L8050_Series" },
    ] },
  };
  const warnings = printerWarnings(status);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /"EPSON_L8050_Series" untuk profil Strip, Struk tidak ditemukan/);
});

test("an unreadable printer status is shown instead of silence", () => {
  const [w] = printerWarnings({ printers: [], error: "powershell timeout", supplies: { paper: [{ label: "4R", printerName: "X" }] } });
  assert.match(w.message, /tidak bisa dibaca: powershell timeout/);
  assert.deepEqual(printerWarnings(null), []);
});

test("on a Mac the profile's display name matches the CUPS queue, as it does when printing", () => {
  const cups = { name: "EPSON_L8050_Series", description: "EPSON L8050 Series", isOffline: false, statusCode: "ready", profiles: [{ label: "IGNOS ABIANSEMAL" }] };
  const paper = (printerName) => ({ printers: [cups], supplies: { paper: [{ label: "IGNOS ABIANSEMAL", printerName }] } });
  assert.deepEqual(printerWarnings(paper("EPSON L8050 Series")), []);
  assert.deepEqual(printerWarnings(paper("EPSON_L8050_Series")), []);
  assert.deepEqual(printerWarnings({ ...paper("EPSON L8050 Series"), printers: [{ ...cups, description: "" }] }), []); // underscored form
  assert.match(printerWarnings(paper("Canon SELPHY"))[0].message, /"Canon SELPHY" untuk profil IGNOS ABIANSEMAL tidak ditemukan/);
});
