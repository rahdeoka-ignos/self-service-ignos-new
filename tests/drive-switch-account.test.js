// Google Drive studio penuh lalu diganti akun lain: sesi yang tertinggal di antrean pindah ke folder baru.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createQueueUploader } from "../backend/uploadQueue.js";
import { createQueueJob, uploadErrorReason } from "../backend/queueJob.js";
import { folderIsUsable } from "../backend/driveAccount.js";
import { createPanelTokenSource, drivePanelLoginChanged, parseDriveCloud } from "../backend/driveCloud.js";
import { afterLinkChange, waitsForStaff, LINK_CHANGED } from "../backend/softcopySend.js";

const PARENT_ERROR = "Insufficient permissions for the specified parent.";
const FILES = ["one.jpg", "two.jpg", "receipt.pdf"];

/** Two Google accounts; a folder takes files only from the account that made it. */
function fakeDrive() {
  const d = { account: "lama", full: false, folders: {}, checks: 0 };
  const api = { files: { get: async ({ fileId }) => {
    d.checks++;
    const own = d.folders[fileId].account === d.account;
    return { data: { id: fileId, trashed: Boolean(d.folders[fileId].trashed), ownedByMe: own, capabilities: { canAddChildren: own } } };
  } } };
  d.createFolder = async (name, { now } = {}) => {
    d.lastTime = now?.toISOString();
    const id = `${d.account}-${Object.keys(d.folders).length + 1}`;
    d.folders[id] = { account: d.account, files: [] };
    return { folderId: id, photosFolderId: id, folderName: name, webViewLink: `https://drive/${id}` };
  };
  d.folderUsable = (id) => folderIsUsable(api, id);
  d.uploadFiles = async (files, id, progress) => {
    for (const file of files) {
      if (d.folders[id].account !== d.account) throw new Error(PARENT_ERROR);
      if (d.full && d.folders[id].files.length >= 1) throw new Error("The user's Drive storage quota has been exceeded.");
      d.folders[id].files.push(path.basename(file));
      await progress(0, 0, path.basename(file), "done");
    }
  };
  return d;
}

function setup(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drive-switch-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, "log", () => {});
  const queueDir = path.join(root, "queue"), archiveDir = path.join(root, "archive"), folder = path.join(queueDir, "Dewi - 14.32");
  fs.mkdirSync(folder, { recursive: true });
  for (const name of FILES) fs.writeFileSync(path.join(folder, name), "x");
  fs.writeFileSync(path.join(folder, "session_info.json"), JSON.stringify({ id: "s1", timestamp: "2026-12-23T06:32:00.000Z", date: "2026-12-23", customerName: "Dewi", files: FILES }));
  const drive = fakeDrive(), session = {}, changed = [];
  const upload = createQueueUploader({
    queueDir, archiveDir, createFolder: drive.createFolder, uploadFiles: drive.uploadFiles, folderUsable: drive.folderUsable,
    updateSession: (_id, changes) => Object.assign(session, changes), onLinkChanged: (id) => changed.push(id), ...extra,
  });
  const meta = (dir = folder) => JSON.parse(fs.readFileSync(path.join(dir, "session_info.json"), "utf8"));
  return { drive, upload, session, changed, meta, archived: path.join(archiveDir, "2026-12-23", "Dewi - 14.32") };
}

test("after switching accounts a waiting session gets a new folder with all its files", async (t) => {
  const s = setup(t);
  s.drive.full = true;
  await assert.rejects(s.upload("Dewi - 14.32"), /quota/);
  assert.deepEqual(s.meta().uploadedFiles, ["one.jpg"]);

  Object.assign(s.drive, { account: "baru", full: false });
  await s.upload("Dewi - 14.32");
  assert.deepEqual(s.drive.folders["baru-2"].files, FILES); // also the photo that did reach the old Drive
  assert.equal(s.drive.lastTime, "2026-12-23T06:32:00.000Z"); // the day of the session, not of the retry
  assert.equal(s.session.driveWebViewLink, "https://drive/baru-2");
  assert.equal(s.session.driveStatus, "uploaded");
  assert.deepEqual(s.changed, ["s1"]);
  const meta = s.meta(s.archived);
  assert.equal(meta.oldDriveFolders[0].folderId, "lama-1");
  assert.equal("linkChanged" in meta, false);
});

test("the new folder is made once, and staff hears about the link when it is complete", async (t) => {
  const s = setup(t);
  s.drive.full = true;
  await assert.rejects(s.upload("Dewi - 14.32"));
  s.drive.account = "baru"; // full as well
  await assert.rejects(s.upload("Dewi - 14.32"), /quota/);
  assert.deepEqual(s.changed, []);
  s.drive.full = false;
  await s.upload("Dewi - 14.32");
  assert.deepEqual(Object.keys(s.drive.folders), ["lama-1", "baru-2"]);
  assert.deepEqual(s.drive.folders["baru-2"].files, FILES);
  assert.deepEqual(s.changed, ["s1"]);
});

test("same account: the folder and the files already there are kept", async (t) => {
  const s = setup(t);
  s.drive.full = true;
  await assert.rejects(s.upload("Dewi - 14.32"));
  s.drive.full = false;
  await s.upload("Dewi - 14.32");
  assert.deepEqual(Object.keys(s.drive.folders), ["lama-1"]);
  assert.deepEqual(s.drive.folders["lama-1"].files, FILES);
  assert.deepEqual(s.changed, []);
});

test("no internet while checking the folder changes nothing", async (t) => {
  let offline = false;
  const drive = fakeDrive();
  const s = setup(t, { createFolder: drive.createFolder, uploadFiles: drive.uploadFiles,
    folderUsable: async (id) => { if (offline) throw new Error("getaddrinfo ENOTFOUND"); return drive.folderUsable(id); } });
  drive.full = true;
  await assert.rejects(s.upload("Dewi - 14.32"));
  offline = true;
  await assert.rejects(s.upload("Dewi - 14.32"), /ENOTFOUND/);
  assert.deepEqual(Object.keys(drive.folders), ["lama-1"]);
  assert.deepEqual(s.meta().uploadedFiles, ["one.jpg"]);
});

test("a folder made for this upload is not checked; a finished session keeps its old folder", async (t) => {
  let failArchive = true;
  const s = setup(t, { io: { ...fs, renameSync(a, b) { if (failArchive) throw new Error("locked"); fs.renameSync(a, b); } } });
  await assert.rejects(s.upload("Dewi - 14.32", null, { newFolder: true }), /locked/);
  failArchive = false;
  s.drive.account = "baru";
  await s.upload("Dewi - 14.32");
  assert.equal(s.drive.checks, 0);
  assert.deepEqual(Object.keys(s.drive.folders), ["lama-1"]);
});

test("folderIsUsable: only a clear no counts as no", async () => {
  const drive = (answer) => ({ files: { get: async () => { if (answer instanceof Error) throw answer; return { data: answer }; } } });
  const fail = (code, message) => Object.assign(new Error(message), { code });
  assert.equal(await folderIsUsable(drive({ ownedByMe: true, capabilities: { canAddChildren: true } }), "x"), true);
  assert.equal(await folderIsUsable(drive({ capabilities: { canAddChildren: true } }), "x"), true); // shared drive: no owner
  assert.equal(await folderIsUsable(drive({ ownedByMe: true, capabilities: { canAddChildren: false } }), "x"), true); // own folder: let the upload say why
  assert.equal(await folderIsUsable(drive({ ownedByMe: false, capabilities: { canAddChildren: false } }), "x"), false);
  assert.equal(await folderIsUsable(drive({ ownedByMe: true, trashed: true }), "x"), false);
  assert.equal(await folderIsUsable(drive(fail(404, "File not found: x.")), "x"), false);
  assert.equal(await folderIsUsable(drive(fail("403", PARENT_ERROR)), "x"), false);
  await assert.rejects(folderIsUsable(drive(fail(403, "User Rate Limit Exceeded")), "x"), /Rate Limit/);
  await assert.rejects(folderIsUsable(drive(fail("ENOTFOUND", "getaddrinfo ENOTFOUND")), "x"), /ENOTFOUND/);
});

test("another account in the panel: the old access token is dropped and the queue goes on", async (t) => {
  const cloud = (over) => parseDriveCloud({ connected: true, email: "lama@x.id", rootFolderId: "root-lama", ...over });
  assert.equal(drivePanelLoginChanged(cloud(), cloud({ settings: { layout: "flat" } })), false);
  assert.equal(drivePanelLoginChanged(cloud(), cloud({ email: "baru@x.id", rootFolderId: "root-baru" })), true);
  assert.equal(drivePanelLoginChanged(cloud({ needsReconnect: true }), cloud()), true);

  let account = "lama";
  const tokens = createPanelTokenSource({ getConfig: () => ({ url: "http://panel", token: "t" }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ accessToken: account, expiresAt: Date.now() + 3_600_000 }) }) });
  assert.equal((await tokens.get()).accessToken, "lama");
  account = "baru";
  tokens.clear();
  assert.equal((await tokens.get()).accessToken, "baru");

  t.mock.method(console, "error", () => {});
  let full = true;
  const job = createQueueJob({ listFolders: () => ["a"], uploadSession: async () => { if (full) throw new Error("storage quota exceeded"); return {}; } });
  await job.tick().done;
  full = false;
  assert.equal(job.tick().started, false); // still paused
  job.resume();
  assert.equal(job.tick().started, true);
});

test("a session whose link changed returns to the staff list", () => {
  const now = Date.parse("2026-12-24T10:00:00Z");
  const session = (status, timestamp = "2026-12-20T10:00:00Z") => ({ source: "kiosk", customerPhone: "6281234567890", timestamp, softcopySend: { status, sends: 1 } });
  const old = session("sent");
  assert.equal(waitsForStaff(old, now), false);
  const next = { ...old, softcopySend: afterLinkChange(old.softcopySend, now) };
  assert.equal(next.softcopySend.status, LINK_CHANGED);
  assert.equal(waitsForStaff(next, now), true);
  assert.equal(waitsForStaff(next, now + 15 * 86_400_000), false);
  assert.equal(afterLinkChange(undefined, now), null);
  assert.equal(afterLinkChange({ status: "queued" }, now), null); // the outbox sends the new link itself
  assert.equal(waitsForStaff(session("expired", "2026-12-24T09:00:00Z"), now), true); // as before
  assert.equal(waitsForStaff(session("expired"), now), false);
  assert.equal(uploadErrorReason(PARENT_ERROR), "Folder sesi ini ada di akun Google Drive yang lama.");
});
