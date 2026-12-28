// Admin → Penyimpanan → "Sisa antrean upload" never removes photos that are not in Google Drive yet.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanQueue } from "../backend/queueClean.js";
import { queuedSessionIds } from "../backend/sessionFolder.js";
import { summarizeBoothSessions } from "../backend/boothStatus.js";

function queue(t, folders) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-clean-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, meta] of Object.entries(folders)) {
    fs.mkdirSync(path.join(dir, name));
    if (meta === null) continue; // empty folder
    fs.writeFileSync(path.join(dir, name, "a.jpg"), "foto");
    if (meta) fs.writeFileSync(path.join(dir, name, "session_info.json"), typeof meta === "string" ? meta : JSON.stringify(meta));
  }
  return dir;
}

test("only sessions that are completely in Drive are removed", (t) => {
  const dir = queue(t, {
    terunggah: { id: "1", status: "uploaded", files: ["a.jpg"], uploadedFiles: ["a.jpg"] },
    sebagian: { id: "2", status: "queued", files: ["a.jpg", "b.jpg"], uploadedFiles: ["a.jpg"] },
    gagal: { id: "3", status: "queued", files: ["a.jpg"] },
    terputus: { id: "4", status: "staging" },
    aneh: { id: "5", status: "uploaded", files: ["a.jpg", "b.jpg"], uploadedFiles: ["a.jpg"] },
    rusak: "{ bukan json",
    tanpaCatatan: undefined,
    kosong: null,
    sibuk: { id: "6", status: "uploaded", files: ["a.jpg"], uploadedFiles: ["a.jpg"] },
  });
  const result = cleanQueue(dir, { isBusy: (name) => name === "sibuk", sizeOf: () => 10 });
  assert.deepEqual(result, { freedBytes: 20, deletedCount: 2, keptCount: 6 });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["aneh", "gagal", "rusak", "sebagian", "sibuk", "tanpaCatatan", "terputus"]);
  assert.deepEqual(cleanQueue(path.join(dir, "tidak-ada")), { freedBytes: 0, deletedCount: 0, keptCount: 0 });
});

test("a failed session counts as failed only while its photos are still in the queue", (t) => {
  const dir = queue(t, { "Dewi - 14.32": { id: "KIOSK-1", status: "queued" }, "KIOSK-2": undefined });
  const session = (id, driveStatus) => ({ id, driveStatus, date: "2026-12-08", totalPrice: 1000 });
  const sessions = [session("KIOSK-1", "upload_failed"), session("KIOSK-2", "upload_failed"), session("KIOSK-3", "upload_failed"), session("KIOSK-4", "queued"), session("KIOSK-5", "uploaded")];
  const now = summarizeBoothSessions(sessions, "2026-12-08", queuedSessionIds(dir));
  assert.deepEqual([now.driveFailed, now.drivePending, now.sessionsToday, now.revenueToday], [2, 2, 5, 5000]);
  assert.equal(summarizeBoothSessions(sessions, "2026-12-08", queuedSessionIds(path.join(dir, "x"))).driveFailed, 0);
});
