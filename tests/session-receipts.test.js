import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionReceipts, folderOf, isWorkSheet, sessionPhotosDir } from "../backend/sessionReceipts.js";

const PDF = Buffer.from("%PDF-1.3 struk");
const link = (id) => `https://drive.google.com/drive/folders/${id}?usp=drive_link`;

function kiosk(t, session = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-receipts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = { id: `KIOSK-${crypto.randomUUID()}`, customerName: "Dewi", driveWebViewLink: link("folder-1"), ...session };
  const state = { s, sent: [], fail: null, now: Date.now(), ready: true };
  state.make = () => createSessionReceipts({
    dir: path.join(dir, "receipts"), getSessions: () => [structuredClone(state.s)], updateSession: (id, c) => { assert.equal(id, s.id); Object.assign(state.s, c); },
    upload: async (folder, file, localPath, { again }) => {
      state.sent.push({ folder, ...file, again, text: fs.readFileSync(localPath, "latin1") });
      if (state.fail) throw state.fail;
      return "drive-id";
    }, remove: (...a) => state.remove?.(...a), ready: () => state.ready, now: () => state.now, log: { warn() {} },
  });
  state.receipts = state.make();
  return state;
}

test("a paid receipt goes into the customer's folder once", async (t) => {
  const k = kiosk(t, { payment: { status: "sent" } });
  assert.equal(k.receipts.keep(k.s, PDF), true);
  await Promise.all([k.receipts.process(), k.receipts.process()]);
  assert.equal(k.receipts.keep(k.s, PDF), false); // "Cetak lagi" or the page opened again
  await k.receipts.process();
  assert.deepEqual(k.sent, [{ folder: "folder-1", id: `receipt-${k.s.id}`, name: "Struk - Dewi.pdf", again: false, text: PDF.toString() }]);
  assert.equal(k.s.driveReceipt.folderId, "folder-1");
});

test("without a folder or without Drive it waits, also through a restart", async (t) => {
  const k = kiosk(t, { driveWebViewLink: "" });
  k.receipts.keep(k.s, PDF);
  await k.receipts.process();
  k.s.driveWebViewLink = link("folder-2"); // the queue got through
  k.ready = false;
  await k.receipts.process();
  assert.equal(k.sent.length, 0);
  k.ready = true;
  await k.make().process();
  assert.deepEqual(k.sent.map((x) => x.folder), ["folder-2"]);
});

test("a failed upload is tried again later and looks for the copy that may have arrived", async (t) => {
  const k = kiosk(t);
  k.fail = new Error("The user's Drive storage quota has been exceeded.");
  k.receipts.keep(k.s, PDF);
  await k.receipts.process();
  await k.receipts.process(); // too soon
  assert.equal(k.sent.length, 1);
  assert.equal(k.s.driveReceipt.folderId, undefined);
  k.fail = null;
  k.now += 6 * 60_000;
  await k.receipts.process();
  assert.deepEqual(k.sent.map((x) => x.again), [false, true]);
  assert.equal(k.s.driveReceipt.folderId, "folder-1");
});

test("a new folder after switching Google accounts gets the receipt as well; a deleted folder is left alone", async (t) => {
  const k = kiosk(t);
  k.fail = Object.assign(new Error("File not found"), { code: 404 });
  k.receipts.keep(k.s, PDF);
  await k.receipts.process();
  k.now += 6 * 60_000;
  await k.receipts.process();
  assert.equal(k.sent.length, 1);
  k.fail = null;
  k.s.driveWebViewLink = link("folder-new");
  await k.receipts.process();
  assert.deepEqual(k.sent.map((x) => [x.folder, x.again]), [["folder-1", false], ["folder-new", false]]);
});

test("a paid receipt replaces one made before payment, never the other way round", async (t) => {
  const k = kiosk(t, { driveWebViewLink: "", customerName: "Customer", booking: { name: "Dewi / Rian" } });
  assert.equal(k.receipts.keep(k.s, PDF), true);
  k.s.payment = { status: "pending" };
  assert.equal(k.receipts.keep(k.s, Buffer.from("%PDF-lunas")), true);
  delete k.s.payment;
  assert.equal(k.receipts.keep(k.s, PDF), false);
  k.s.driveWebViewLink = link("f");
  await k.receipts.process();
  assert.deepEqual(k.sent.map((x) => [x.name, x.text]), [["Struk - Dewi Rian.pdf", "%PDF-lunas"]]);
});

test("only a PDF of a kiosk session is kept", (t) => {
  const k = kiosk(t);
  for (const bad of [{}, Buffer.from("<html>"), Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024)])]) assert.throws(() => k.receipts.keep(k.s, bad), /File struk/);
  assert.throws(() => k.receipts.keep({ ...k.s, id: "../../x" }, PDF), /ID sesi/);
  assert.equal(folderOf({ driveWebViewLink: "https://evil.test/x" }), null);
  assert.ok(isWorkSheet("struk-tambahan-Dewi.pdf") && isWorkSheet("struk-tambahan-sesi 28-12-2026 10.00.pdf") && !isWorkSheet("print-1.png"));
});

test("staff find the receipt next to the photos, in the queue and later in the archive; it is not uploaded twice", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-receipts-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = { queueDir: path.join(root, "upload_queue"), archiveDir: path.join(root, "archive") };
  const s = { id: `KIOSK-${crypto.randomUUID()}`, date: "2026-12-28", customerName: "Dewi: A?", driveWebViewLink: "" };
  const save = (folder) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "session_info.json"), JSON.stringify({ id: s.id, files: ["a.jpg"] }));
  };
  const make = (log) => createSessionReceipts({ dir: path.join(root, "receipts"), getSessions: () => [s], updateSession: (_, c) => Object.assign(s, c),
    upload: async () => {}, photosDir: (x) => sessionPhotosDir(dirs, x), log });
  const queued = path.join(dirs.queueDir, "Dewi - 14.32");
  save(queued);
  assert.equal(make().keep(s, PDF), true);
  assert.deepEqual(fs.readdirSync(queued).sort(), ["Struk - Dewi- A-.pdf", "session_info.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(queued, "session_info.json"))).files, ["a.jpg"]);

  // Paid after the photos were uploaded: the session is in the archive by then.
  const archived = path.join(dirs.archiveDir, s.date, "Dewi - 14.32");
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  fs.renameSync(queued, archived);
  s.payment = { status: "sent" };
  assert.equal(make().keep(s, Buffer.from("%PDF-1.3 lunas")), true);
  assert.equal(fs.readFileSync(path.join(archived, "Struk - Dewi- A-.pdf"), "latin1"), "%PDF-1.3 lunas");

  // Photos already removed from this computer: the receipt is still kept for Drive.
  fs.rmSync(archived, { recursive: true });
  delete s.driveReceipt;
  assert.equal(make().keep(s, PDF), true);
  assert.equal(sessionPhotosDir(dirs, s), null);
});

test("a cancelled payment takes its receipt out of the folder before the next one goes in", async (t) => {
  const k = kiosk(t, { payment: { status: "sent" } });
  const events = [];
  k.remove = async (folder, id) => { events.push([folder, id, k.sent.length]); if (k.removeFail) throw k.removeFail; };
  const receipts = k.make();
  receipts.keep(k.s, PDF);
  await receipts.process();
  k.s.payment = undefined;
  receipts.cancel(k.s);
  assert.deepEqual(k.s.driveReceipt, { paid: false, name: "Struk - Dewi.pdf", stale: true });
  k.removeFail = new Error("offline");
  await receipts.process();
  k.s.payment = { status: "sent" }; // paid again meanwhile
  assert.equal(receipts.keep(k.s, Buffer.from("%PDF-baru")), true);
  await receipts.process();
  assert.equal(k.sent.length, 1); // the old one is still there
  k.removeFail = null;
  k.now += 6 * 60_000;
  await receipts.process();
  assert.deepEqual(events.at(-1), ["folder-1", `receipt-${k.s.id}`, 1]);
  assert.deepEqual([k.sent.length, k.sent[1].text, k.s.driveReceipt], [2, "%PDF-baru", { paid: true, name: "Struk - Dewi.pdf", triedIn: "folder-1", folderId: "folder-1" }]);
});

test("a cancelled payment whose receipt never left the kiosk leaves nothing behind", async (t) => {
  const k = kiosk(t, { payment: { status: "local" }, driveWebViewLink: "" });
  k.receipts.keep(k.s, PDF);
  k.s.payment = undefined;
  k.receipts.cancel(k.s);
  assert.equal(k.s.driveReceipt, undefined);
  k.s.driveWebViewLink = link("folder-1");
  await k.receipts.process();
  assert.equal(k.sent.length, 0);
  k.receipts.cancel(k.s); // nothing to cancel
});
