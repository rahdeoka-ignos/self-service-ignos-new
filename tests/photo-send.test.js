import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import sharp from "sharp";
import { Readable } from "node:stream";
import { boothUrl, screenLabel, createScreenPresence, createPhotoInbox, sendPhotosToBooth, MAX_PHOTOS } from "../backend/photoSend.js";
import { HUB_TOKEN_HEADER, tokenMatches } from "../backend/printHub.js";
import { normalizeReport } from "../backend/boothStatus.js";
import { createAdminSessions, staffMayCall } from "../backend/security.js";
import { createCameraImporter } from "../backend/cameraImport.js";
sharp.cache(false);

const tmp = (t, name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pocip-${name}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const jpeg = () => sharp({ create: { width: 24, height: 24, channels: 3, background: "#58a" } }).jpeg().toBuffer();

test("the hub reaches a booth at the address its status reports came from", () => {
  assert.equal(boothUrl({ ip: "::ffff:192.168.1.21" }), "http://192.168.1.21:5000");
  assert.equal(boothUrl({ ip: "192.168.1.22", port: 5066 }), "http://192.168.1.22:5066");
  assert.equal(boothUrl({ ip: "::1" }), "http://127.0.0.1:5000");
  assert.equal(boothUrl({ ip: "fe80::1" }), "http://[fe80::1]:5000");
  assert.equal(boothUrl({ ip: null }), null);
  assert.equal(boothUrl({ ip: "10.0.0.5", port: 99999 }), "http://10.0.0.5:5000");
});

test("a booth is in use while its customer screen is inside a session and reported recently", () => {
  let t = 0;
  const presence = createScreenPresence({ now: () => t });
  assert.deepEqual(presence.state(), { busy: false, screen: null, agoSec: null });
  presence.report("/templates");
  assert.equal(presence.state().busy, true);
  assert.equal(presence.state().screen, "Pilih template");
  presence.report("/admin/pricing"); // the admin window does not count as the customer screen
  assert.equal(presence.state().path, "/templates");
  presence.report("/");
  assert.equal(presence.state().busy, false);
  presence.report("/arrange-photos");
  t += 3 * 60_000; // screen closed or stuck: no longer blocks
  assert.equal(presence.state().busy, false);
  assert.equal(screenLabel("/keychain-arrangement"), "Add-on");
});

test("booth status reports carry the booth's port and customer screen, with sane types", () => {
  const r = normalizeReport({ hostname: "mini-2", port: "5000", screen: { busy: true, label: "Susun foto".repeat(10), agoSec: "12" } });
  assert.equal(r.port, 5000);
  assert.equal(r.screen.busy, true);
  assert.equal(r.screen.label.length, 40);
  assert.equal(r.screen.agoSec, 12);
  assert.equal(normalizeReport({ screen: "x" }).screen, null);
});

test("the inbox takes one complete batch at a time and refuses half or odd transfers", async (t) => {
  const dir = path.join(tmp(t, "inbox"), "photo-inbox");
  let now = 0;
  const inbox = createPhotoInbox({ dir, now: () => now, ttlMs: 1000 });
  assert.throws(() => inbox.begin({ count: 0 }), /1–/);
  assert.throws(() => inbox.begin({ count: MAX_PHOTOS + 1 }), /1–/);
  const { batchId } = inbox.begin({ count: 2, clearExisting: false, from: "Kasir" });
  assert.throws(() => inbox.begin({ count: 1 }), (e) => e.status === 409);
  const photo = await jpeg();
  await assert.rejects(inbox.put(batchId, 0, "notes.txt", Readable.from([photo]), photo.length), /Format/);
  await assert.rejects(inbox.put(batchId, 5, "a.jpg", Readable.from([photo]), photo.length), /Nomor/);
  await assert.rejects(inbox.put(batchId, 0, "a.jpg", Readable.from([photo.subarray(0, 10)]), photo.length), /belum lengkap/);
  await inbox.put(batchId, 1, "../../b.JPG", Readable.from([photo]), photo.length);
  assert.throws(() => inbox.commit(batchId), /1 dari 2/);
  await inbox.put(batchId, 0, "a.jpg", Readable.from([photo.subarray(0, 5), photo.subarray(5)]), photo.length);
  const batch = inbox.commit(batchId);
  assert.deepEqual(batch.files.map((f) => f.originalname), ["a.jpg", "b.JPG"]);
  assert.ok(batch.files.every((f) => f.path.startsWith(dir) && fs.statSync(f.path).size === photo.length));
  assert.equal(batch.clearExisting, false);
  batch.finish();
  assert.equal(fs.existsSync(path.join(dir, batchId)), false);
  // An abandoned batch expires and frees the booth for the next send.
  const second = inbox.begin({ count: 1 });
  now += 2000;
  assert.equal(inbox.pending, 0);
  assert.throws(() => inbox.commit(second.batchId), (e) => e.status === 404);
});

/** A booth with the same receive routes as server.js, over real HTTP. */
async function startBooth(t, { token = "rahasia", busy = false, install } = {}) {
  const dir = tmp(t, "booth");
  const inbox = createPhotoInbox({ dir: path.join(dir, "photo-inbox") });
  const gallery = path.join(dir, "photos");
  fs.mkdirSync(gallery);
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => (tokenMatches(req.headers[HUB_TOKEN_HEADER], token) ? next() : res.status(401).json({ success: false, error: "Token salah." }));
  app.post("/api/print-hub/photos/begin", auth, (req, res) => {
    if (busy && req.body.force !== true) return res.status(409).json({ success: false, busy: true, screen: "Susun foto", error: "Booth sedang dipakai pelanggan." });
    res.json({ success: true, ...inbox.begin(req.body) });
  });
  app.put("/api/print-hub/photos/:batch/:index", auth, async (req, res) => {
    try { res.json({ success: true, ...(await inbox.put(req.params.batch, req.params.index, decodeURIComponent(req.headers["x-photo-name"]), req, Number(req.headers["content-length"]))) }); }
    catch (err) { res.status(err.status || 400).json({ success: false, error: err.message }); }
  });
  app.post("/api/print-hub/photos/:batch/commit", auth, (req, res) => {
    const batch = inbox.commit(req.params.batch);
    for (const f of batch.files) fs.copyFileSync(f.path, path.join(gallery, f.originalname));
    install?.(batch);
    batch.finish();
    res.json({ success: true, count: batch.files.length, message: "ok" });
  });
  const aborted = [];
  app.post("/api/print-hub/photos/:batch/abort", auth, (req, res) => { aborted.push(req.params.batch); inbox.abort(req.params.batch); res.json({ success: true }); });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, gallery, inbox, aborted };
}

test("the cashier sends photos to a booth over the network, one by one, with progress", async (t) => {
  const booth = await startBooth(t);
  const src = tmp(t, "hub");
  const photo = await jpeg();
  const files = ["IMG 1.jpg", "IMG_2.jpg", "edit-lightroom.jpg"].map((name) => {
    fs.writeFileSync(path.join(src, name), photo);
    return { path: path.join(src, name), name };
  });
  const seen = [];
  const result = await sendPhotosToBooth({ url: booth.url, token: "rahasia", files, onProgress: (n, total) => seen.push(`${n}/${total}`) });
  assert.equal(result.count, 3);
  assert.deepEqual(seen, ["1/3", "2/3", "3/3"]);
  assert.deepEqual(fs.readdirSync(booth.gallery).sort(), ["IMG 1.jpg", "IMG_2.jpg", "edit-lightroom.jpg"]);
  assert.equal(booth.inbox.pending, 0);

  await assert.rejects(sendPhotosToBooth({ url: booth.url, token: "salah", files }), /Token salah/);
  await assert.rejects(sendPhotosToBooth({ url: null, token: "rahasia", files }), /Alamat booth/);
  await assert.rejects(sendPhotosToBooth({ url: "http://127.0.0.1:9", token: "rahasia", files, timeoutMs: 3000 }), /tidak bisa dihubungi/);
});

test("a booth in use answers 'busy'; the cashier can still send on purpose; a failed send is cleaned up", async (t) => {
  const booth = await startBooth(t, { busy: true });
  const src = tmp(t, "hub2");
  fs.writeFileSync(path.join(src, "a.jpg"), await jpeg());
  const files = [{ path: path.join(src, "a.jpg"), name: "a.jpg" }];
  await assert.rejects(sendPhotosToBooth({ url: booth.url, token: "rahasia", files }), (e) => e.status === 409 && e.busy === true && e.screen === "Susun foto");
  assert.equal((await sendPhotosToBooth({ url: booth.url, token: "rahasia", files, force: true })).count, 1);

  const bad = [{ path: path.join(src, "a.jpg"), name: "a.gif" }];
  await assert.rejects(sendPhotosToBooth({ url: booth.url, token: "rahasia", files: bad, force: true }), /Format/);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(booth.aborted.length, 1);
  assert.equal(booth.inbox.pending, 0);
});

test("a camera import can go to a booth: checked here, sent, nothing added to this computer's gallery", async (t) => {
  const root = tmp(t, "import");
  const dirs = Object.fromEntries(["photosDir", "thumbsDir", "storageDir", "cacheDir", "source"].map((n) => [n, path.join(root, n)]));
  Object.values(dirs).forEach((d) => fs.mkdirSync(d));
  const photo = await jpeg();
  fs.writeFileSync(path.join(dirs.photosDir, "old.jpg"), photo);
  fs.writeFileSync(path.join(dirs.source, "a.jpg"), photo);
  fs.writeFileSync(path.join(dirs.source, "b.jpg"), photo);
  let config = { presets: { custom: { path: dirs.source, defaultMinutes: 30 }, studio: {} } };
  const importer = createCameraImporter({ ...dirs, runMtp: null, resolveFolders: (s) => [{ folderName: "DCIM", folderPath: s }], readConfig: () => config, saveConfig: (c) => { config = c; } });
  const scan = await importer.scan({ presetId: "custom" });
  const ids = scan.candidates.map((c) => c.id);

  // Booth busy: nothing is recorded, the error says so, and the import can be retried.
  const busy = Object.assign(new Error("Booth sedang dipakai pelanggan."), { status: 409, busy: true, screen: "Susun foto" });
  await assert.rejects(importer.import({ scanId: scan.scanId, ids, deliverTo: "mini-2", deliver: async () => { throw busy; } }),
    (e) => e.status === 409 && e.busy === true && e.screen === "Susun foto");
  assert.equal(importer.busy, false);

  let delivered;
  const result = await importer.import({ scanId: scan.scanId, ids, deliverTo: "mini-2", deliver: async (files, onProgress) => {
    delivered = files.map((f) => ({ name: f.name, size: fs.statSync(f.path).size }));
    onProgress(files.length, files.length);
    return { count: files.length, target: { id: "mini-2", name: "Booth 2" }, message: "terkirim" };
  } });
  assert.equal(result.count, 2);
  assert.equal(result.target.name, "Booth 2");
  assert.equal(delivered.length, 2);
  assert.ok(delivered.every((f) => f.size === photo.length));
  assert.deepEqual(fs.readdirSync(dirs.photosDir), ["old.jpg"], "this computer's gallery is untouched");
  assert.deepEqual(fs.readdirSync(dirs.storageDir), [], "the copies made for sending are removed");
  assert.equal(config.lastImport.sentTo, "Booth 2");
  assert.equal(importer.progress.phase, "complete");
  // Importing the same selection to this computer instead is a different import.
  await assert.rejects(importer.import({ scanId: scan.scanId, ids }), /sudah diimpor/);
});

test("booth receive routes skip the PIN (they check the hub token); the cashier's staff PIN may send", () => {
  const sessions = createAdminSessions();
  const pass = (method, p) => {
    let ok = false;
    const res = { status: () => ({ json: () => {} }) };
    sessions.middleware({ method, path: p, headers: {}, cookies: {} }, res, () => { ok = true; });
    return ok;
  };
  assert.equal(pass("POST", "/print-hub/photos/begin"), true);
  assert.equal(pass("PUT", "/print-hub/photos/3f0c8a1e-aaaa-bbbb-cccc-1234567890ab/7"), true);
  assert.equal(pass("POST", "/print-hub/photos/3f0c8a1e-aaaa-bbbb-cccc-1234567890ab/commit"), true);
  assert.equal(pass("POST", "/print-hub/photos/x/../../security/reset-pin"), false);
  assert.equal(pass("POST", "/kiosk/screen"), true);
  assert.equal(pass("GET", "/photo-send/targets"), false);
  assert.equal(staffMayCall("GET /photo-send/targets"), true);
  assert.equal(staffMayCall("POST /upload-photos"), true);
});
