import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionReceipts, folderOf, isWorkSheet } from "../backend/sessionReceipts.js";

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
    }, ready: () => state.ready, now: () => state.now, log: { warn() {} },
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
