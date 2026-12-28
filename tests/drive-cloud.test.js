import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeDriveSettings, parseDriveCloud, readDriveCloud, writeDriveCloud, usesPanelDrive,
  sessionFolderPlan, filesToUpload, createPanelTokenSource, DRIVE_DEFAULTS,
} from "../backend/driveCloud.js";
import { createConfigSync } from "../backend/configSync.js";

test("owner Drive choices are cleaned like the panel does", () => {
  assert.deepEqual(normalizeDriveSettings(null), { ...DRIVE_DEFAULTS });
  assert.deepEqual(normalizeDriveSettings({ layout: "date", folderPrefix: "  Ignos /\\ Bali\n", link: "private", deleteAfterDays: 30, contents: "prints" }),
    { layout: "date", folderPrefix: "Ignos Bali", link: "private", deleteAfterDays: 30, contents: "prints" });
  assert.deepEqual(normalizeDriveSettings({ layout: "x", link: "public", deleteAfterDays: 3, contents: "?" , folderPrefix: "a".repeat(80) }),
    { ...DRIVE_DEFAULTS, folderPrefix: "a".repeat(40) });
});

test("the panel's drive block is kept on disk; never a token", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-cloud-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "drive-cloud.json");
  assert.equal(readDriveCloud(file).connected, false);
  assert.equal(writeDriveCloud(file, { connected: true, email: "studio@gmail.test", rootFolderId: "root-folder", accessToken: "nope", settings: { layout: "flat" } }), true);
  assert.equal(writeDriveCloud(file, { connected: true, email: "studio@gmail.test", rootFolderId: "root-folder", settings: { layout: "flat" } }), false); // unchanged
  const saved = readDriveCloud(file);
  assert.equal(saved.settings.layout, "flat");
  assert.equal(usesPanelDrive(saved), true);
  assert.equal(fs.readFileSync(file, "utf8").includes("nope"), false);
  assert.equal(usesPanelDrive(parseDriveCloud({ connected: true, needsReconnect: true })), false);
  assert.equal(parseDriveCloud({ rootFolderId: "../../etc" }).rootFolderId, null);
});

test("session folder plan follows the layout and the name prefix", () => {
  const now = new Date(2026, 0, 7, 9, 5);
  assert.deepEqual(sessionFolderPlan({ settings: {}, branch: "Tabanan", studioName: "Lumen", customerName: "budi", now }), {
    parents: [{ name: "Tabanan", alternatives: [] }, { name: "januari", alternatives: [] }, { name: "7 - JAN", alternatives: ["07 - JAN"] }],
    name: "LUMEN - 09.05 (budi)",
  });
  assert.equal(sessionFolderPlan({ settings: {}, now }).name, "SESI FOTO - 09.05");
  assert.deepEqual(sessionFolderPlan({ settings: { layout: "date" }, studioName: "Lumen", now }).parents, [{ name: "2026-01-07", alternatives: [] }]);
  assert.deepEqual(sessionFolderPlan({ settings: { layout: "flat", folderPrefix: "Ignos" }, studioName: "Lumen", customerName: "a", now }),
    { parents: [], name: "2026-01-07 09.05 - IGNOS (a)" });
});

test("Isi upload picks prints, raw photos or everything", () => {
  const names = ["IMG_1.jpg", "IMG_2.jpg", "print-1.png", "struk.pdf"];
  const prints = ["print-1.png", "struk.pdf"];
  assert.deepEqual(filesToUpload(names, prints, "all"), names);
  assert.deepEqual(filesToUpload(names, prints, "prints"), ["print-1.png", "struk.pdf"]);
  assert.deepEqual(filesToUpload(names, prints, "raw"), ["IMG_1.jpg", "IMG_2.jpg"]);
  assert.deepEqual(filesToUpload(names, prints, "weird"), names);
  // A softcopy-only Pas Foto is the product itself: it goes along whatever the owner chose.
  const pas = "pasfoto-softcopy-3x4-1.jpg";
  for (const contents of ["all", "prints", "raw"]) assert.ok(filesToUpload([...names, pas], [...prints, pas], contents).includes(pas), contents);
});

test("access tokens come from the panel and are reused until close to expiry", async () => {
  let clock = 1_000_000;
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts.headers["X-Pocip-Token"]]);
    return { ok: true, status: 200, json: async () => ({ success: true, accessToken: `tok-${calls.length}`, expiresAt: clock + 3_600_000, rootFolderId: "root-folder" }) };
  };
  const source = createPanelTokenSource({ getConfig: () => ({ url: "https://panel.test", token: "branch-token" }), fetchImpl, now: () => clock });
  assert.equal(source.available(), true);
  const [a, b] = await Promise.all([source.get(), source.get()]); // one request for both
  assert.equal(a.accessToken, "tok-1");
  assert.equal(b.accessToken, "tok-1");
  assert.deepEqual(calls, [["https://panel.test/api/v1/drive/token", "branch-token"]]);
  clock += 3_500_000; // less than 2 minutes left
  assert.equal((await source.get()).accessToken, "tok-2");

  const offline = createPanelTokenSource({ getConfig: () => null });
  assert.equal(offline.available(), false);
  await assert.rejects(offline.get(), /belum tersambung ke server owner/);

  const reconnect = createPanelTokenSource({
    getConfig: () => ({ url: "https://panel.test", token: "t" }),
    fetchImpl: async () => ({ ok: false, status: 409, json: async () => ({ code: "drive_reconnect", error: "Sambungkan ulang dari panel owner." }) }),
  });
  await assert.rejects(reconnect.get(), (err) => err.code === "drive_reconnect" && /Sambungkan ulang/.test(err.message));
});

test("config sync hands the panel's drive block over and notes a change", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-sync-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seen = [];
  const sync = createConfigSync({
    stateFile: path.join(dir, "state.json"), docs: {}, assets: { has: () => false },
    onDrive: (drive) => { seen.push(drive); return seen.length === 1; }, log: { log() {} },
  });
  const api = { get: async () => ({ docs: {}, assets: [], drive: { connected: true, settings: { layout: "flat" } } }) };
  assert.deepEqual(await sync.syncOnce(api), ["pengaturan Google Drive diperbarui"]);
  assert.deepEqual(await sync.syncOnce(api), []);
  await sync.syncOnce({ get: async () => ({ docs: {}, assets: [] }) }); // older server: nothing
  assert.equal(seen.length, 2);
});
