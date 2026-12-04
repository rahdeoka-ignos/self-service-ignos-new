import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBoothResults, safeSegment, witaStamp, defaultResultsFolder, DEFAULT_FOLDER_NAME } from "../backend/boothResults.js";
import { createPrintLog, printFileOf, matchesBooth, THIS_COMPUTER } from "../backend/printLog.js";
import { versionAtLeast, boothCanReceive, sendPhotosToBooth, PHOTO_SEND_MIN_VERSION } from "../backend/photoSend.js";
import { normalizeReport } from "../backend/boothStatus.js";
import { staffMayCall } from "../backend/security.js";
import { openFolderCommand } from "../backend/revealFile.js";

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("booth names become safe folder names on Windows and macOS", () => {
  assert.equal(safeSegment("Booth 1"), "Booth 1");
  assert.equal(safeSegment('Booth: "A/B"?'), "Booth- -A-B--");
  assert.equal(safeSegment("  ..  "), "Booth");
  assert.equal(safeSegment("CON"), "Booth");
  assert.equal(safeSegment(""), "Booth");
  assert.equal(safeSegment("x".repeat(90)).length, 40);
});

test("date and time of a backup are in WITA", () => {
  // 23:30 UTC on 3 Dec is already 4 Dec in WITA (UTC+8).
  assert.deepEqual(witaStamp(new Date("2026-12-03T23:30:05Z")), { day: "2026-12-04", time: "07.30.05" });
  assert.deepEqual(witaStamp(new Date("2026-12-04T06:05:09Z")), { day: "2026-12-04", time: "14.05.09" });
});

test("default folder is Pictures/Pocip Hasil Booth in the user's home", () => {
  assert.equal(defaultResultsFolder("/Users/kasir"), path.join("/Users/kasir", "Pictures", DEFAULT_FOLDER_NAME));
});

test("a booth's print is copied to <folder>/<day>/<booth>/ and the folder can be changed", async (t) => {
  const root = tmp(t, "pocip-hasil-");
  const src = path.join(root, "hub-123.png");
  fs.writeFileSync(src, "png-bytes");
  const results = createBoothResults({ configFile: path.join(root, "data", "booth-results.json"), defaultFolder: path.join(root, "Bawaan"),
    now: () => new Date("2026-12-04T06:05:09Z") });
  assert.deepEqual(results.config(), { folder: path.join(root, "Bawaan"), isDefault: true, defaultFolder: path.join(root, "Bawaan") });

  const saved = await results.save(src, { booth: "Booth 2", productType: "4r" });
  assert.equal(path.dirname(saved), path.join(root, "Bawaan", "2026-12-04", "Booth 2"));
  assert.match(path.basename(saved), /^14\.05\.09-4r-[0-9a-f]{6}\.png$/);
  assert.equal(fs.readFileSync(saved, "utf8"), "png-bytes");
  assert.ok(fs.existsSync(src), "the original stays for printing");

  // Two prints in the same second do not overwrite each other.
  const again = await results.save(src, { booth: "Booth 2", productType: "4r" });
  assert.notEqual(again, saved);

  const own = path.join(root, "Cadangan Studio");
  assert.equal(results.setFolder(own).folder, own);
  assert.equal(results.config().isDefault, false);
  assert.deepEqual(fs.readdirSync(own), [], "the write check leaves nothing behind");
  const moved = await results.save(path.join(root, "hub-123.png"), { booth: "../Booth 3", productType: "keychain-kotak-plastik" });
  assert.ok(moved.startsWith(path.join(own, "2026-12-04") + path.sep));
  assert.equal(path.basename(path.dirname(moved)), "-Booth 3");
  assert.ok(fs.existsSync(saved), "earlier copies stay where they were");

  assert.throws(() => results.setFolder("relatif/folder"), (e) => e.status === 400 && /lengkap/.test(e.message));
  assert.equal(results.config().folder, own, "a refused folder changes nothing");
  assert.equal(results.setFolder("").isDefault, true);
  assert.equal(results.ensureFolder(), path.join(root, "Bawaan"));
});

test("Riwayat Cetak keeps the booth and its backup file, and filters per booth", (t) => {
  const root = tmp(t, "pocip-log-");
  const log = createPrintLog({ file: path.join(root, "print-log.json") });
  const backup = path.join(root, "14.05.09-4r-abc123.png");
  fs.writeFileSync(backup, "x");
  log.record({ filename: "print-1.png", productType: "4r", copies: 1, status: "submitted" });
  const fromBooth = log.record({ filename: path.basename(backup), file: backup, booth: "Booth 1", productType: "4r", copies: 2, status: "submitted" });
  log.record({ filename: "b.png", file: path.join(root, "missing.png"), booth: "Booth 2", productType: "4r", status: "failed", error: "x" });
  assert.equal(fromBooth.booth, "Booth 1");
  assert.equal(fromBooth.file, backup);

  assert.equal(log.list().length, 3);
  assert.deepEqual(log.list({ booth: THIS_COMPUTER }).map((e) => e.filename), ["print-1.png"]);
  assert.deepEqual(log.list({ booth: "Booth 1" }).map((e) => e.filename), [path.basename(backup)]);
  assert.deepEqual(log.list({ booth: "Booth 2", status: "submitted" }), []);
  assert.equal(matchesBooth({ booth: "Booth 1" }, undefined), true);

  const files = new Map([["print-1.png", "/arsip/print-1.png"], [path.basename(backup), "/elsewhere/same-name.png"]]);
  assert.equal(printFileOf(log.list({ booth: THIS_COMPUTER })[0], files), "/arsip/print-1.png");
  assert.equal(printFileOf(fromBooth, files), backup, "the backup copy wins over a file of the same name");
  assert.equal(printFileOf(log.list({ booth: "Booth 2" })[0], files), null, "a deleted backup is gone");
  assert.equal(printFileOf(null, files), null);
});

test("booth versions: 1.0.14 booths are known by their port, older ones need an update", () => {
  assert.equal(PHOTO_SEND_MIN_VERSION, "1.0.14");
  assert.equal(versionAtLeast("1.0.14", "1.0.14"), true);
  assert.equal(versionAtLeast("1.0.15", "1.0.14"), true);
  assert.equal(versionAtLeast("1.1.0", "1.0.14"), true);
  assert.equal(versionAtLeast("1.0.9", "1.0.14"), false);
  assert.equal(versionAtLeast("1.0.13", "1.0.14"), false);
  assert.equal(boothCanReceive({ appVersion: "1.0.15", port: 5000 }), true);
  assert.equal(boothCanReceive({ appVersion: "1.0.12" }), false);
  assert.equal(boothCanReceive({ port: 5000 }), true, "1.0.14 reports its port but no version");
  assert.equal(boothCanReceive({ port: null }), false, "older booths report neither");
  assert.equal(normalizeReport({ appVersion: "1.0.15" }).appVersion, "1.0.15");
  assert.equal(normalizeReport({}).appVersion, null);
});

test("an old booth that asks for its admin PIN is reported as needing an update", async (t) => {
  const root = tmp(t, "pocip-send-");
  const photo = path.join(root, "a.jpg");
  fs.writeFileSync(photo, "jpg");
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  await assert.rejects(
    sendPhotosToBooth({ url: "http://booth:5000", token: "t", files: [{ path: photo, name: "a.jpg" }],
      fetchImpl: reply(401, { success: false, error: "Sesi admin berakhir. Masukkan PIN kembali." }) }),
    (e) => e.outdated === true && /versi terbaru/.test(e.message) && /1\.0\.14/.test(e.message));
  await assert.rejects(
    sendPhotosToBooth({ url: "http://booth:5000", token: "t", files: [{ path: photo, name: "a.jpg" }],
      fetchImpl: reply(401, { success: false, error: "Token pusat print di booth berbeda. Samakan di Printer & Kertas → Pusat Print." }) }),
    (e) => !e.outdated && /Token pusat print/.test(e.message));
});

test("staff may see and open the backup folder, only the owner may change it", () => {
  assert.equal(staffMayCall("GET /booth-results"), true);
  assert.equal(staffMayCall("POST /booth-results/open"), true);
  assert.equal(staffMayCall("PUT /booth-results"), false);
});

test("the folder opens in File Explorer / Finder", () => {
  assert.equal(openFolderCommand("win32", "C:/Foto/Hasil").cmd, "explorer.exe");
  assert.deepEqual(openFolderCommand("win32", "C:/Foto/Hasil").args, ["C:\\Foto\\Hasil"]);
  assert.deepEqual(openFolderCommand("darwin", "/Users/k/Pictures/x"), { cmd: "open", args: ["/Users/k/Pictures/x"], options: {} });
});

test("the print hub backs up a booth's print before printing it, and records it with the booth", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const start = server.indexOf('app.post("/api/print-hub/jobs"');
  const handler = server.slice(start, server.indexOf("\n});", start));
  const save = handler.indexOf("boothResults.save(req.file.path");
  const print = handler.indexOf("autoPrintFile(req.file.path");
  assert.ok(save > 0 && print > save, "copy first, then print");
  assert.match(handler, /booth: kiosk/);
  assert.match(handler, /status: "failed"/, "failed prints are recorded too");
  assert.match(server, /printLog\.list\(\{ booth: THIS_COMPUTER, limit: 500 \}\)/, "the hub's own status counts only its own prints");
});
