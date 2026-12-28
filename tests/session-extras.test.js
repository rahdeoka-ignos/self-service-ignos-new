// Tambahan customer: a finished session gets an addition of its own (backend/sessionExtras.js).
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createSessionExtras, firstSession, nameOf, sharedDriveFolder } from "../backend/sessionExtras.js";
import { createCurrentCustomer } from "../backend/sessionCustomer.js";
import { createQueueUploader, WAITS_FOR_FIRST } from "../backend/uploadQueue.js";
import { createSessionReceipts } from "../backend/sessionReceipts.js";
import { buildTransaction } from "../backend/transactionSync.js";
import { sessionBill } from "../backend/webBooking.js";
import { writeJsonAtomic } from "../backend/safety.js";
import { homeShortcuts } from "../src/utils/homeShortcuts.js";

const id = () => `KIOSK-${crypto.randomUUID()}`;
const jpg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).jpeg().toBuffer();

function studio(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-extra-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (...p) => path.join(root, ...p);
  for (const d of ["photos", "thumbs", "queue", "archive", "imports", "data"]) fs.mkdirSync(at(d));
  const list = (...p) => { try { return fs.readdirSync(at(...p)).sort(); } catch { return []; } };
  const currentCustomer = createCurrentCustomer({ file: at("data", "current-customer.json"), listPhotos: () => list("photos").filter((f) => /\.jpg$/.test(f)) });
  const sessions = [];
  const make = () => createSessionExtras({ stateFile: at("data", "session-extra.json"), workDir: at("extra"), photosDir: at("photos"), thumbsDir: at("thumbs"),
    queueDir: at("queue"), archiveDir: at("archive"), backupsDir: at("imports"), getSessions: () => sessions, currentCustomer, log: { warn() {} } });
  /** A finished session with its photos in the archive (or the queue). */
  const finished = (o = {}, { queued = false, files = ["a.jpg", "b.jpg", "print.jpg"], driveFolder = { folderId: "F1", photosFolderId: "P1", folderName: "Dewi", webViewLink: "https://drive.google.com/drive/folders/F1" } } = {}) => {
    const s = { id: id(), date: "2026-12-28", time: "14.32", source: "kiosk", customerName: "Dewi", ...o };
    const dir = queued ? ["queue", `${s.customerName} - 14.32`] : ["archive", s.date, `${s.customerName} - 14.32`];
    fs.mkdirSync(at(...dir), { recursive: true });
    for (const f of files) fs.writeFileSync(at(...dir, f), jpg);
    writeJsonAtomic(at(...dir, "session_info.json"), { ...s, printFiles: ["print.jpg"], ...(driveFolder ? { driveFolder } : {}) });
    sessions.unshift(s);
    return s;
  };
  /** Staff imports photos of a customer, as the camera import does. */
  const imported = (name, files, booking) => {
    for (const d of ["photos", "thumbs"]) { for (const f of list(d)) fs.rmSync(at(d, f)); for (const f of files) fs.writeFileSync(at(d, f), jpg); }
    currentCustomer.set(name, { source: "camera", booking });
  };
  return { at, list, sessions, currentCustomer, extras: make(), make, finished, imported };
}

test("the photos of the finished session are back in the gallery, and the next customer's return afterwards", async (t) => {
  const k = studio(t);
  const dewi = k.finished();
  k.imported("Rian", ["r1.jpg", "r2.jpg"], { id: 7 });
  assert.equal(k.extras.photoCounter()(dewi), 2); // without the print
  assert.deepEqual(await k.extras.open(dewi), { photos: 2 });
  assert.deepEqual(k.list("photos"), ["a.jpg", "b.jpg"]);
  assert.deepEqual(k.list("thumbs"), ["a.jpg", "b.jpg"]);
  assert.equal(k.currentCustomer.get().name, "Dewi");
  assert.equal(k.currentCustomer.get().booking, undefined);

  fs.writeFileSync(k.at("photos", "print-9.jpg"), jpg);
  k.currentCustomer.keepFile("print-9.jpg");
  k.extras.keepPrint("print-9.jpg");
  assert.equal(k.extras.fileKind("a.jpg", false), null); // a borrowed copy does not go to Drive again
  assert.equal(k.extras.fileKind("print-9.jpg", false), "print");
  fs.rmSync(k.at("photos", "print-9.jpg")); // moved into the queue with the session

  assert.equal(await k.make().close({ done: true }), true); // also after a restart of the server
  assert.deepEqual(k.list("photos"), ["r1.jpg", "r2.jpg"]);
  assert.deepEqual(k.list("thumbs"), ["r1.jpg", "r2.jpg"]);
  assert.deepEqual([k.currentCustomer.get().name, k.currentCustomer.get().booking.id], ["Rian", 7]);
  assert.deepEqual(k.list("archive", "2026-12-28", "Dewi - 14.32"), ["a.jpg", "b.jpg", "print.jpg", "session_info.json"]);
  assert.equal(await k.extras.close(), false);
  assert.equal(fs.existsSync(k.at("extra")), false);
});

test("an addition the customer gives up leaves an empty gallery and keeps its prints with the first session", async (t) => {
  const k = studio(t);
  const dewi = k.finished({}, { queued: true });
  await k.extras.open(dewi);
  fs.writeFileSync(k.at("photos", "print-9.jpg"), jpg);
  k.extras.keepPrint("print-9.jpg");
  await k.extras.close();
  assert.deepEqual(k.list("photos"), []);
  assert.equal(k.currentCustomer.get().name, "");
  assert.ok(k.list("queue", "Dewi - 14.32").includes("print-9.jpg"));
  assert.equal(k.extras.active(), false);
});

test("photos imported for another customer meanwhile are never touched", async (t) => {
  const k = studio(t);
  const dewi = k.finished();
  k.imported("Rian", ["r1.jpg"]);
  await k.extras.open(dewi);
  k.imported("Sari", ["s1.jpg"]);
  assert.equal(k.extras.fileKind("s1.jpg", false), null);
  assert.equal(k.extras.fileKind("print-9.jpg", true), "print");
  await k.extras.close({ done: true });
  assert.deepEqual(k.list("photos"), ["s1.jpg"]);
  assert.equal(k.currentCustomer.get().name, "Sari");
  const [backup] = k.list("imports");
  assert.deepEqual(k.list("imports", backup, "previous-gallery", "photos"), ["r1.jpg"]); // Rian's, like after any import
});

test("photos that drop into the gallery by themselves meanwhile are the next customer's", async (t) => {
  for (const name of ["Dewi", "Customer"]) { // also when the finished session has no name
    const k = studio(t);
    const first = k.finished({ customerName: name });
    k.imported("Rian", ["r1.jpg"]);
    await k.extras.open(first);
    fs.writeFileSync(k.at("photos", "p.jpg"), jpg);
    k.extras.keepPrint("p.jpg");
    k.currentCustomer.keepFile("p.jpg");
    for (const d of ["photos", "thumbs"]) fs.writeFileSync(k.at(d, "DSC_9.jpg"), jpg);
    k.currentCustomer.get(); // the kiosk asks for the name: it ended
    assert.deepEqual([k.extras.fileKind("DSC_9.jpg", false), k.extras.fileKind("a.jpg", false), k.extras.fileKind("p.jpg", false)], [null, null, "print"], name);
    await k.extras.close();
    assert.deepEqual([k.list("photos"), k.list("thumbs")], [["DSC_9.jpg", "r1.jpg"], ["DSC_9.jpg", "r1.jpg"]], name);
    assert.ok(k.list("archive", "2026-12-28", `${name} - 14.32`).includes("p.jpg"), name);
    assert.equal(k.currentCustomer.get().name, "", name);
  }
});

test("photos that are gone: imported again under the same name they are used, otherwise the gallery is empty", async (t) => {
  const k = studio(t);
  const dewi = k.finished({}, { files: ["print.jpg"] });
  k.imported("Rian", ["r1.jpg"]);
  assert.equal(k.extras.photoCounter()(dewi), 0);
  assert.deepEqual(await k.extras.open(dewi), { photos: 0 });
  assert.deepEqual(k.list("photos"), []); // not somebody else's photos
  await k.extras.close();
  assert.deepEqual(k.list("photos"), ["r1.jpg"]);

  k.imported("dewi", ["d1.jpg"]);
  assert.equal(k.extras.photoCounter()(dewi), 1);
  await k.extras.open(dewi);
  assert.equal(k.extras.fileKind("d1.jpg", false), "photo"); // kept with the addition, for a next one
  await k.extras.close(); // given up: another try finds them
  assert.deepEqual([k.list("photos"), k.currentCustomer.get().name], [["d1.jpg"], "dewi"]);
});

test("a second addition finds the photos kept with the first one", async (t) => {
  const k = studio(t);
  const dewi = k.finished({}, { files: [] });
  const extra = { id: id(), date: dewi.date, time: "15.10", source: "kiosk", customerName: "Dewi", extraOf: dewi.id };
  k.sessions.unshift(extra);
  fs.mkdirSync(k.at("queue", "Dewi - 14.32"));
  for (const f of ["d1.jpg", "p.jpg"]) fs.writeFileSync(k.at("queue", "Dewi - 14.32", f), jpg);
  writeJsonAtomic(k.at("queue", "Dewi - 14.32", "session_info.json"), { ...extra, printFiles: ["p.jpg"] });
  assert.equal(k.extras.photoCounter()(dewi), 1);
  assert.equal(firstSession(k.sessions, extra.id), dewi);
  assert.equal(firstSession(k.sessions, "KIOSK-../../x"), null);
  assert.equal(firstSession([{ ...dewi, source: "cashier" }], dewi.id), null);
  assert.equal(nameOf({ customerName: "Customer", booking: { name: "Dewi Lestari" } }), "Dewi Lestari");
});

function uploader(k, { usable = () => true } = {}) {
  const log = { made: 0, sent: [], updates: {} };
  const upload = createQueueUploader({
    queueDir: k.at("queue"), archiveDir: k.at("archive"),
    createFolder: async () => { log.made++; return { folderId: `NEW${log.made}`, folderName: "Baru", webViewLink: `https://drive.google.com/drive/folders/NEW${log.made}` }; },
    uploadFiles: async (files, folder, done) => { for (const f of files) { log.sent.push([path.basename(f), folder]); await done(1, 1, path.basename(f), "done"); } },
    updateSession: (sid, c) => { log.updates[sid] = { ...log.updates[sid], ...c }; },
    folderUsable: async (f) => usable(f),
    firstFolder: (sid) => sharedDriveFolder({ queueDir: k.at("queue"), archiveDir: k.at("archive") }, firstSession(k.sessions, sid)),
  });
  const queueExtra = (first) => {
    const meta = { id: id(), date: first.date, time: "15.10", customerName: "Dewi", extraOf: first.id, files: ["p.jpg"], status: "queued" };
    fs.mkdirSync(k.at("queue", "Tambahan"));
    fs.writeFileSync(k.at("queue", "Tambahan", "p.jpg"), jpg);
    writeJsonAtomic(k.at("queue", "Tambahan", "session_info.json"), meta);
    return meta;
  };
  return { log, upload, queueExtra };
}

test("prints of an addition go into the Drive folder the customer already has", async (t) => {
  const k = studio(t);
  const { log, upload, queueExtra } = uploader(k);
  const extra = queueExtra(k.finished());
  await upload("Tambahan");
  assert.deepEqual([log.sent, log.made], [[["p.jpg", "P1"]], 0]);
  assert.equal(log.updates[extra.id].driveWebViewLink, "https://drive.google.com/drive/folders/F1");
});

test("without a folder for the first session it waits, then follows it", async (t) => {
  const k = studio(t);
  const { log, upload, queueExtra } = uploader(k);
  const dewi = k.finished({}, { queued: true, driveFolder: null });
  const extra = queueExtra(dewi);
  await assert.rejects(upload("Tambahan"), { message: WAITS_FOR_FIRST });
  assert.equal(log.updates[extra.id].driveStatus, "queued"); // waiting, not failed
  await upload("Dewi - 14.32");
  await upload("Tambahan");
  assert.equal(log.made, 1);
  assert.deepEqual(log.sent.at(-1), ["p.jpg", "NEW1"]);
});

test("another Google account: the addition waits for a queued first session, or gets a folder of its own", async (t) => {
  const queued = studio(t);
  const a = uploader(queued, { usable: (f) => f !== "P1" });
  a.queueExtra(queued.finished({}, { queued: true }));
  await assert.rejects(a.upload("Tambahan"), { message: WAITS_FOR_FIRST });

  const done = studio(t);
  const b = uploader(done, { usable: (f) => f !== "P1" });
  b.queueExtra(done.finished());
  await b.upload("Tambahan");
  assert.deepEqual([b.log.made, b.log.sent], [1, [["p.jpg", "NEW1"]]]);
});

test("a first session whose folder on this computer is gone still gives its Drive link", (t) => {
  const k = studio(t);
  const dirs = { queueDir: k.at("queue"), archiveDir: k.at("archive") };
  const s = { id: id(), date: "2026-12-28", driveWebViewLink: "https://drive.google.com/drive/folders/F9?usp=x", driveFolderName: "Dewi" };
  assert.deepEqual([sharedDriveFolder(dirs, s).folder.folderId, sharedDriveFolder(dirs, s).queued], ["F9", false]);
  assert.deepEqual(sharedDriveFolder(dirs, null), { folder: null, queued: false });
});

test("the bill, the receipt and the panel know it is an addition", (t) => {
  const k = studio(t);
  const s = { id: id(), timestamp: "2026-12-28T07:10:00Z", time: "15.10", source: "kiosk", customerName: "Dewi", addonsOnly: true, extraOf: "KIOSK-1", extraOfTime: "14.32",
    peopleCount: 0, basePrice: 0, miscAddons: [{ name: "Kotak Plastik", qty: 1, price: 35000 }], totalAddonsPrice: 35000, totalPrice: 35000 };
  const bill = sessionBill(s);
  assert.deepEqual([bill.extraOf, bill.items, bill.due], [{ id: "KIOSK-1", time: "14.32" }, [], 35000]);
  assert.equal("extraOf" in sessionBill({ ...s, extraOf: undefined }), false);
  assert.equal(buildTransaction(s).extraOf, "KIOSK-1");
  assert.equal("extraOf" in buildTransaction({ ...s, extraOf: undefined }), false); // old records keep their hash
  const receipts = createSessionReceipts({ dir: k.at("receipts"), getSessions: () => [s], updateSession: (_, c) => Object.assign(s, c), upload: async () => {} });
  receipts.keep(s, Buffer.from("%PDF-1.3"));
  assert.equal(s.driveReceipt.name, "Struk tambahan - Dewi 15.10.pdf");
});

test("staff find it in the menu while add-ons are sold, also when the customers' own shortcut is off", () => {
  const sold = [{ enabled: true }];
  assert.equal(homeShortcuts({ enableHomeAddonsShortcut: false }, sold).extra, true);
  assert.equal(homeShortcuts({ enableAddonsStep: false }, sold).extra, false);
  assert.equal(homeShortcuts({ freeEventMode: true }, sold).extra, false);
  assert.equal(homeShortcuts({}, [{ enabled: false }]).extra, false);
});
