// Nama folder sesi di antrean dan arsip: "Dewi - 14.32" di komputer yang mencetak sendiri.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sessionFolderName, findSessionFolder, freeFolderName } from "../backend/sessionFolder.js";
import { createQueueUploader } from "../backend/uploadQueue.js";
import { childPath, writeJsonAtomic } from "../backend/safety.js";
import { safeSegment } from "../backend/boothResults.js";

const ID = "KIOSK-1fac8239-501f-4ca0-bb9a-975a079d23ec";
const OTHER = "KIOSK-7a53ee7e-4713-45f6-bb74-5262aa4df0db";
const startedAt = new Date("2026-12-09T06:32:10Z"); // 14.32 WITA

function dirs(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-folder-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const queueDir = path.join(root, "queue"), archiveDir = path.join(root, "archive");
  fs.mkdirSync(queueDir);
  fs.mkdirSync(archiveDir);
  return { queueDir, archiveDir };
}
const save = (queueDir, folder, id) => {
  writeJsonAtomic(path.join(queueDir, folder, "session_info.json"), { id, date: "2026-12-09", customerName: "Dewi", files: ["a.jpg"], status: "queued" });
  fs.writeFileSync(path.join(queueDir, folder, "a.jpg"), id);
};

test("a computer that prints itself names the folder after the customer and the start of the session", (t) => {
  const { queueDir } = dirs(t);
  const name = (o) => sessionFolderName({ queueDir, sessionId: ID, startedAt, standalone: true, ...o });
  assert.equal(name({ customerName: "Dewi" }), "Dewi - 14.32");
  assert.equal(name({ customerName: "" }), "Customer - 14.32");
  for (const odd of ["A/B\\..\\C", "..", "CON", "Ayu & Budi.", 'x:"y"?', "é".repeat(60)]) {
    assert.doesNotThrow(() => childPath(queueDir, name({ customerName: odd })), odd);
  }
  assert.equal(safeSegment("A\\B"), "A-B");
});

test("a hub or booth keeps the session id", (t) => {
  const { queueDir } = dirs(t);
  assert.equal(sessionFolderName({ queueDir, sessionId: ID, customerName: "Dewi", startedAt, standalone: false }), ID);
});

test("the same name and minute never share a folder, and a repeated save finds its own", (t) => {
  const { queueDir } = dirs(t);
  const name = (sessionId, standalone = true) => sessionFolderName({ queueDir, sessionId, customerName: "Dewi", startedAt, standalone });
  save(queueDir, name(ID), ID);
  assert.equal(name(OTHER), "Dewi - 14.32 (2)");
  save(queueDir, name(OTHER), OTHER);
  assert.equal(name(ID), "Dewi - 14.32");
  assert.equal(name(OTHER), "Dewi - 14.32 (2)");
  assert.equal(name(ID, false), "Dewi - 14.32"); // the setting changed in between
  assert.equal(findSessionFolder(queueDir, "KIOSK-none"), null);
  assert.equal(findSessionFolder(path.join(queueDir, "missing"), ID), null);
});

test("a session queued by an older version keeps its KIOSK folder", (t) => {
  const { queueDir } = dirs(t);
  fs.mkdirSync(path.join(queueDir, ID));
  assert.equal(sessionFolderName({ queueDir, sessionId: ID, customerName: "Dewi", startedAt, standalone: true }), ID);
});

test("archiving a second session with the same folder name keeps both", async (t) => {
  const f = dirs(t);
  const seen = [];
  const upload = createQueueUploader({ ...f, createFolder: async () => ({ folderId: "id" }), updateSession() {},
    uploadFiles: async (files, _id, progress) => {
      seen.push(upload.isActive("Dewi - 14.32"));
      for (const file of files) await progress(0, 0, path.basename(file), "done");
    } });
  for (const id of [ID, OTHER]) {
    save(f.queueDir, "Dewi - 14.32", id);
    await upload("Dewi - 14.32");
  }
  const day = path.join(f.archiveDir, "2026-12-09");
  assert.deepEqual(fs.readdirSync(day).sort(), ["Dewi - 14.32", "Dewi - 14.32 (2)"]);
  assert.equal(fs.readFileSync(path.join(day, "Dewi - 14.32", "a.jpg"), "utf8"), ID);
  assert.equal(fs.readFileSync(path.join(day, "Dewi - 14.32 (2)", "a.jpg"), "utf8"), OTHER);
  assert.deepEqual(seen, [true, true]);
  assert.equal(upload.isActive("Dewi - 14.32"), false);
  assert.equal(freeFolderName(day, "Budi - 09.00"), "Budi - 09.00");
});
