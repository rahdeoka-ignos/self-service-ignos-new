// Nama customer diisi staf saat import foto, lalu jadi nama folder di semua tempat:
// Google Drive ("IGNOS STUDIO - 14.32 (Dewi)") dan Hasil Booth di pusat print ("Booth 1/Dewi 14.32/").
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import multer from "multer";
import sharp from "sharp";
import { Readable } from "node:stream";
import { cleanCustomerName, requireCustomerName, parseSessionStart, createCurrentCustomer, galleryStillMatches, CUSTOMER_NAME_MAX } from "../backend/sessionCustomer.js";
import { createBoothResults, customerFolder } from "../backend/boothResults.js";
import { forwardPrintJob, parseHubConfig, HUB_TOKEN_HEADER, tokenMatches } from "../backend/printHub.js";
import { createPhotoInbox } from "../backend/photoSend.js";
import { createQueueUploader } from "../backend/uploadQueue.js";
import { sessionFolderPlan } from "../backend/driveCloud.js";

const TOKEN = "t".repeat(48);
const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the name the staff types is tidied: no @, single spaces, no control characters, 40 letters", () => {
  assert.equal(cleanCustomerName("  Dewi   Ayu "), "Dewi Ayu");
  assert.equal(cleanCustomerName("@dewi"), "dewi");
  assert.equal(cleanCustomerName("Dewi\nAyu\t"), "Dewi Ayu");
  assert.equal(cleanCustomerName(undefined), "");
  assert.equal(cleanCustomerName("x".repeat(80)).length, CUSTOMER_NAME_MAX);
});

test("importing photos needs a customer name", () => {
  assert.equal(requireCustomerName(" Dewi "), "Dewi");
  assert.throws(() => requireCustomerName("   "), (e) => e.status === 400 && /nama customer/.test(e.message));
  assert.throws(() => requireCustomerName(undefined), /nama customer/);
});

test("the session start from the kiosk is used only when it is a sane time", () => {
  const now = new Date("2026-12-09T06:40:00Z");
  assert.equal(parseSessionStart("2026-12-09T06:32:10.000Z", now).toISOString(), "2026-12-09T06:32:10.000Z");
  assert.equal(parseSessionStart(String(now.getTime() - 60_000), now).getTime(), now.getTime() - 60_000);
  assert.equal(parseSessionStart("", now), null);
  assert.equal(parseSessionStart("bukan tanggal", now), null);
  assert.equal(parseSessionStart("2020-01-01T00:00:00Z", now), null); // booth clock far off
});

test("the gallery remembers the name of its import until the next import", (t) => {
  const file = path.join(tmp(t, "pocip-customer-"), "data", "current-customer.json");
  const current = createCurrentCustomer({ file, now: () => new Date("2026-12-09T06:30:00Z") });
  assert.deepEqual(current.get(), { name: "", importedAt: null, source: null });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  current.set("  @Dewi ", { source: "camera" });
  assert.deepEqual(current.get(), { name: "Dewi", importedAt: "2026-12-09T06:30:00.000Z", source: "camera" });
  // Photos from an older cashier arrive without a name: the previous customer's name is not reused.
  current.set("", { source: "Kasir" });
  assert.equal(current.get().name, "");
  fs.writeFileSync(file, "{rusak");
  assert.equal(current.get().name, "");
});

test("the name belongs to the photos imported with it", () => {
  assert.equal(galleryStillMatches(["a.jpg", "b.jpg"], ["a.jpg", "b.jpg"]), true);
  // Photos removed (deleted, or a partial clean) are fine.
  assert.equal(galleryStillMatches(["a.jpg", "b.jpg"], ["b.jpg"]), true);
  // An empty gallery or a photo that did not come with the import means another customer.
  assert.equal(galleryStillMatches(["a.jpg"], []), false);
  assert.equal(galleryStillMatches(["a.jpg"], ["a.jpg", "hotfolder-1.jpg"]), false);
  // A name saved by 1.0.27 has no photo list: it cannot be checked, so it is not reused.
  assert.equal(galleryStillMatches(undefined, ["a.jpg"]), false);
});

test("the gallery name ends when the gallery changes outside an import, and stays ended", (t) => {
  const dir = tmp(t, "pocip-customer-gallery-");
  const file = path.join(dir, "current-customer.json");
  let gallery = ["DSCF1.JPG", "DSCF2.JPG"];
  const current = createCurrentCustomer({ file, now: () => new Date("2026-12-09T06:30:00Z"), listPhotos: () => gallery });
  current.set("Dewi", { source: "camera" });
  assert.equal(current.get().name, "Dewi");
  // The same customer plays again with the same photos: still Dewi.
  assert.equal(current.get().name, "Dewi");
  // Prints of the session land in the gallery folder; they do not end the name.
  current.keepFile("4r-1765261800000.png");
  gallery = [...gallery, "4r-1765261800000.png"];
  assert.equal(current.get().name, "Dewi");
  // A photo exported straight into the folder (hot folder / Lightroom) belongs to someone else.
  gallery = [...gallery, "LR-0001.jpg"];
  assert.equal(current.get().name, "");
  // Ended for good, even when that photo is removed again.
  gallery = ["DSCF1.JPG"];
  assert.equal(current.get().name, "");
  // A new import names the gallery again.
  current.set("Budi", { source: "upload" });
  assert.equal(current.get().name, "Budi");
  // The session finished: its photos moved to the upload queue, the gallery is empty.
  gallery = [];
  assert.deepEqual(current.get(), { name: "", importedAt: null, source: null });
});

test("a print saved while no name is set does not bring a name back", (t) => {
  const dir = tmp(t, "pocip-customer-nokeep-");
  const file = path.join(dir, "current-customer.json");
  const current = createCurrentCustomer({ file, listPhotos: () => ["x.png"] });
  current.keepFile("x.png");
  assert.equal(fs.existsSync(file), false);
  current.set("", { source: "Kasir" });
  current.keepFile("x.png");
  assert.equal(current.get().name, "");
});

test("server.js lists the gallery for the name and keeps the session's prints", () => {
  const server = read("server.js");
  assert.match(server, /createCurrentCustomer\(\{[\s\S]{0,200}listPhotos: \(\) =>.*readdirSync\(PHOTOS_DIR\)/);
  assert.match(server, /upload\.single\("file"\)[\s\S]{0,200}currentCustomer\.keepFile\(req\.file\.filename\)/);
});

test("a customer's prints folder is '<Nama> <HH.mm>' of the session start in WITA", () => {
  // 06:32 UTC = 14.32 WITA
  assert.deepEqual(customerFolder({ name: "Dewi", startedAt: new Date("2026-12-09T06:32:59Z") }), { day: "2026-12-09", name: "Dewi 14.32" });
  // A session "hanya add-on" has no name.
  assert.deepEqual(customerFolder({ name: "", startedAt: new Date("2026-12-09T06:32:00Z") }), { day: "2026-12-09", name: "Customer 14.32" });
  // Characters a folder cannot hold are replaced.
  assert.equal(customerFolder({ name: 'Dewi/Ayu: "VIP"', startedAt: new Date("2026-12-09T06:32:00Z") }).name, "Dewi-Ayu- -VIP- 14.32");
  // A session that starts before midnight WITA stays on that day, even when printed after midnight.
  assert.equal(customerFolder({ name: "Budi", startedAt: new Date("2026-12-09T15:58:00Z") }).day, "2026-12-09");
});

test("Hasil Booth: every print of one customer goes to Booth/<Nama HH.mm>/, older booths stay flat", async (t) => {
  const root = tmp(t, "pocip-hasil-cust-");
  const src = path.join(root, "hub-1.png");
  fs.writeFileSync(src, "PNG");
  const folder = path.join(root, "Hasil");
  fs.mkdirSync(folder);
  const config = path.join(root, "booth-results.json");
  fs.writeFileSync(config, JSON.stringify({ folder }));
  const results = createBoothResults({ configFile: config, defaultFolder: path.join(root, "default") });
  const startedAt = new Date("2026-12-09T06:32:00Z");

  const sheet = await results.save(src, { booth: "Booth 1", productType: "4r", at: new Date("2026-12-09T06:40:05Z"), customer: { name: "Dewi", startedAt } });
  const keychain = await results.save(src, { booth: "Booth 1", productType: "keychain-kotak-plastik", at: new Date("2026-12-09T06:41:00Z"), customer: { name: "Dewi", startedAt } });
  const dewi = path.join(folder, "2026-12-09", "Booth 1", "Dewi 14.32");
  assert.equal(path.dirname(sheet), dewi);
  assert.equal(path.dirname(keychain), dewi);
  assert.match(path.basename(sheet), /^14\.40\.05-4r-[0-9a-f]{6}\.png$/);
  assert.match(path.basename(keychain), /^14\.41\.00-keychain-kotak-plastik-[0-9a-f]{6}\.png$/);

  const other = await results.save(src, { booth: "Booth 1", productType: "4r", at: new Date("2026-12-09T07:05:00Z"), customer: { name: "Budi", startedAt: new Date("2026-12-09T07:01:00Z") } });
  assert.equal(path.dirname(other), path.join(folder, "2026-12-09", "Booth 1", "Budi 15.01"));

  const old = await results.save(src, { booth: "Booth 2", productType: "4r", at: new Date("2026-12-09T06:40:05Z") });
  assert.equal(path.dirname(old), path.join(folder, "2026-12-09", "Booth 2"));
});

test("a booth sends the customer and session start with each print to the hub", async (t) => {
  const dir = tmp(t, "pocip-hub-cust-");
  const received = [];
  const app = express();
  app.post("/api/print-hub/jobs", (req, res, next) => (tokenMatches(req.headers[HUB_TOKEN_HEADER], TOKEN) ? next() : res.status(401).end()),
    multer({ dest: dir }).single("file"), (req, res) => { received.push({ ...req.query }); res.json({ success: true, printStatus: "submitted" }); });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  const hub = parseHubConfig({ role: "kiosk", token: TOKEN, url: `http://127.0.0.1:${server.address().port}`, name: "Booth 1" });
  const file = path.join(dir, "print.png");
  fs.writeFileSync(file, "PNG");

  await forwardPrintJob({ hub, filePath: file, productType: "4r", customer: { name: "Dewi", startedAt: new Date("2026-12-09T06:32:00Z") } });
  await forwardPrintJob({ hub, filePath: file, productType: "4r" }); // reprint from Riwayat Cetak: no customer
  assert.deepEqual(received, [
    { printProfile: "4r", kiosk: "Booth 1", customer: "Dewi", sessionAt: "2026-12-09T06:32:00.000Z" },
    { printProfile: "4r", kiosk: "Booth 1" },
  ]);
});

test("photos the cashier sends to a booth carry the customer name", async (t) => {
  const inbox = createPhotoInbox({ dir: path.join(tmp(t, "pocip-inbox-cust-"), "photo-inbox") });
  const photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).jpeg().toBuffer();
  const { batchId } = inbox.begin({ count: 1, from: "Kasir", customerName: " @Dewi " });
  await inbox.put(batchId, 0, "a.jpg", Readable.from([photo]), photo.length);
  const batch = inbox.commit(batchId);
  assert.equal(batch.customerName, "Dewi");
  batch.finish();
  // An older cashier sends no name.
  const old = inbox.begin({ count: 1, from: "Kasir" });
  await inbox.put(old.batchId, 0, "b.jpg", Readable.from([photo]), photo.length);
  const oldBatch = inbox.commit(old.batchId);
  assert.equal(oldBatch.customerName, "");
  oldBatch.finish();
});

test("the Drive folder is named after the import name and the session start", () => {
  const startedAt = new Date(2026, 11, 9, 14, 32); // local time, like the kiosk computer
  const plan = sessionFolderPlan({ settings: {}, studioName: "IGNOS STUDIO", customerName: "Dewi", now: startedAt });
  assert.equal(plan.name, "IGNOS STUDIO - 14.32 (Dewi)");
});

test("a queued session uploaded later keeps the session's time in its Drive folder name", async (t) => {
  const root = tmp(t, "pocip-queue-cust-");
  const queueDir = path.join(root, "queue");
  const archiveDir = path.join(root, "archive");
  fs.mkdirSync(path.join(queueDir, "KIOSK-1"), { recursive: true });
  fs.mkdirSync(archiveDir);
  fs.writeFileSync(path.join(queueDir, "KIOSK-1", "a.jpg"), "x");
  fs.writeFileSync(path.join(queueDir, "KIOSK-1", "session_info.json"), JSON.stringify({
    id: "KIOSK-1", customerName: "Dewi", branch: null, date: "2026-12-09", files: ["a.jpg"], status: "queued",
    sessionStartedAt: "2026-12-09T06:32:00.000Z",
  }));
  const calls = [];
  const upload = createQueueUploader({
    queueDir, archiveDir, updateSession() {},
    createFolder: async (...args) => { calls.push(args); return { folderId: "d", folderName: "IGNOS STUDIO", webViewLink: "l" }; },
    uploadFiles: async (files, _id, progress) => { for (const f of files) await progress(0, 0, path.basename(f), "done"); },
  });
  await upload("KIOSK-1");
  assert.equal(calls[0][0], "Dewi");
  assert.equal(calls[0][1].now.toISOString(), "2026-12-09T06:32:00.000Z");
});

test("server and kiosk use the import name everywhere, never the Instagram username", () => {
  const server = read("server.js");
  // Both imports (camera and manual upload) require the name and store it with the gallery.
  assert.equal((server.match(/requireCustomerName\(/g) || []).length, 2);
  assert.match(server, /currentCustomer\.set\(customerName, \{ source: "camera", booking \}\)/);
  assert.match(server, /currentCustomer\.set\(customerName, \{ source: "upload", booking \}\)/);
  assert.match(server, /currentCustomer\.set\(batch\.customerName \|\| ""/);
  assert.match(server, /app\.get\("\/api\/current-customer"/);
  assert.match(server, /boothResults\.save\(req\.file\.path, \{ booth: kiosk, productType, customer \}\)/);
  // The customer screen (no PIN) reads it when a session starts.
  assert.match(read("backend/security.js"), /const publicRoutes = new Set\(\[[^\]]*"GET \/current-customer"/);

  const finish = read("src/utils/sessionFinish.ts");
  assert.doesNotMatch(finish, /instagramUsernames\[0\]/);
  assert.match(finish, /getSessionCustomer\(\)\.name/);
  assert.match(finish, /sessionStartedAt: getSessionCustomer\(\)\.startedAt/);

  // Paid softcopy no longer asks the customer for a name.
  const story = read("src/app/screens/AddOns/Storyquestion.tsx");
  assert.doesNotMatch(story, /Masukkan Nama Customer/);
  assert.doesNotMatch(story, /setCustomerName/);

  // Every kiosk print tells the hub whose session it is.
  for (const file of ["src/utils/print4r.ts", "src/utils/printA4.ts", "src/utils/Printidcard.ts", "src/utils/printKeychain.ts", "src/app/screens/AddOns/PasFoto.tsx"]) {
    const src = read(file);
    const prints = (src.match(/api\/save-print\?/g) || []).length;
    assert.ok(prints > 0, file);
    assert.equal((src.match(/sessionPrintQuery\(\)\}`/g) || []).length, prints, `${file}: setiap cetak membawa nama customer`);
  }

  const modal = read("src/app/components/CameraImportModal.tsx");
  assert.match(modal, /formData\.append\("customerName"/);
  assert.match(modal, /customerName: customerName\.trim\(\),/);
});
