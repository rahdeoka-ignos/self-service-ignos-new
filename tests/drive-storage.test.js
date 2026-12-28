// Google Drive penuh: sisa ruang yang ditampilkan di Pesan Softcopy, dan unggah otomatis yang jalan lagi begitu ada ruang.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { storageState, createStorageCheck } from "../backend/driveAccount.js";
import { createQueueJob } from "../backend/queueJob.js";

const GB = 1024 ** 3;

test("Google's quota becomes ok, low or full; an unlimited account has no level", () => {
  const level = (free) => storageState({ limit: String(15 * GB), usage: String(15 * GB - free) }).level;
  assert.deepEqual([level(5 * GB), level(GB), level(10 * 1024 ** 2), level(-GB)], ["ok", "low", "full", "full"]);
  assert.deepEqual(storageState({ limit: String(15 * GB), usage: String(16 * GB) }), { limitBytes: 15 * GB, freeBytes: 0, level: "full" });
  for (const quota of [undefined, {}, { usage: "10" }, { limit: "0", usage: "1" }, { limit: "100" }]) assert.equal(storageState(quota), null);
});

test("the space is asked once a minute per account, at once after changing accounts, and never breaks the status", async () => {
  let t = 0, asked = 0;
  const check = createStorageCheck({ now: () => t });
  const load = (usage) => async () => { asked++; return { limit: String(15 * GB), usage: String(usage) }; };
  assert.equal((await check("lama", load(15 * GB))).level, "full");
  t = 30_000;
  assert.equal((await check("lama", load(0))).level, "full");
  assert.equal(asked, 1);
  assert.equal((await check("baru", load(0))).level, "ok");
  t = 100_000;
  assert.equal(await check("baru", async () => { throw new Error("offline"); }), null);
});

test("a full Drive that gets room again is retried without waiting the hour out", async () => {
  let t = 0, full = true, uploads = 0;
  const job = createQueueJob({ listFolders: () => (uploads ? [] : ["a"]), now: () => t,
    uploadSession: async () => { if (full) throw new Error("The user's Drive storage quota has been exceeded."); uploads++; return {}; } });
  const error = console.error; console.error = () => {};
  await job.tick().done;
  console.error = error;
  assert.equal(job.status().autoPausedKind, "quota");
  job.driveSpace("full");
  job.driveSpace(null); // Google did not answer: nothing changes
  t = 60_000;
  assert.equal(job.tick().started, false);
  full = false;
  job.driveSpace("ok");
  assert.equal(job.status().autoPausedKind, null);
  await job.tick().done;
  assert.equal(uploads, 1);
});

test("changing accounts: the old login stays until the new one is finished, and Google asks which account", () => {
  const page = fs.readFileSync(new URL("../src/app/screens/AdminMessagePage.tsx", import.meta.url), "utf8");
  const start = page.indexOf("const handleSwitchDrive");
  assert.doesNotMatch(page.slice(start, page.indexOf("const handleDisconnectDrive")), /disconnect/);
  assert.match(page, /st\.connected && \(!before \|\| st\.connectedAt !== /);
  const drive = fs.readFileSync(new URL("../gdrive.js", import.meta.url), "utf8");
  assert.match(drive, /prompt: "select_account consent"/);
  assert.match(drive, /connectedAt: settings\.connectedAt/);
});
