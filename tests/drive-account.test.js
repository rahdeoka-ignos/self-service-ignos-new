import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DRIVE_SCOPE, FULL_DRIVE_SCOPE, LEGACY_PARENT_FOLDER_ID,
  pickOAuthClient, tokenIssuer, rootFolderPlan, settingsAfterLogin, createStateStore,
  findLegacyClientFile, readDriveSettings, writeDriveSettings,
} from "../backend/driveAccount.js";

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-drive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function clientFile(dir, name, id) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify({ installed: { client_id: id, client_secret: `secret-${id}`, redirect_uris: ["http://localhost"] } }));
  return file;
}

test("new sign-ins use Pocip's bundled client; a saved login keeps the client that issued it", (t) => {
  const dir = tempDir(t);
  const bundled = clientFile(dir, "google-oauth-client.json", "pocip-id");
  const legacy = clientFile(dir, "client_secret_ignos.apps.googleusercontent.com.json", "ignos-id");

  assert.equal(pickOAuthClient({ bundledFile: bundled, legacyFile: legacy }).source, "pocip");
  assert.equal(pickOAuthClient({ bundledFile: path.join(dir, "missing.json"), legacyFile: legacy }).source, "legacy");
  assert.equal(pickOAuthClient({ bundledFile: bundled, legacyFile: legacy, issuedBy: "ignos-id" }).clientId, "ignos-id");
  assert.equal(pickOAuthClient({ bundledFile: bundled, legacyFile: null, issuedBy: "ignos-id" }), null); // its client is gone
  assert.equal(pickOAuthClient({ bundledFile: null, legacyFile: null }), null);

  // IGNOS's token from before this change has no recorded client: it came from the legacy client.
  assert.equal(tokenIssuer({}, { refresh_token: "r" }, legacy), "ignos-id");
  assert.equal(tokenIssuer({ clientId: "pocip-id" }, { refresh_token: "r" }, legacy), "pocip-id");
  assert.equal(tokenIssuer({}, null, legacy), null);
  assert.equal(findLegacyClientFile(dir), legacy);
});

test("softcopy folder: the studio's own folder, IGNOS's old folder only for its old full-Drive login", () => {
  assert.deepEqual(rootFolderPlan({ rootFolderId: "abc" }, { scope: DRIVE_SCOPE }), { id: "abc" });
  assert.deepEqual(rootFolderPlan({}, { scope: `${FULL_DRIVE_SCOPE} openid` }), { id: LEGACY_PARENT_FOLDER_ID, legacy: true });
  assert.deepEqual(rootFolderPlan({ clientId: "pocip-id" }, { scope: FULL_DRIVE_SCOPE }), { create: true }); // new-style login
  assert.deepEqual(rootFolderPlan({}, { scope: DRIVE_SCOPE }), { create: true });
});

test("signing in again with the same account keeps the folder; another account starts a new one", () => {
  const prev = { clientId: "pocip-id", email: "studio@gmail.com", rootFolderId: "f1", rootFolderName: "Pocip Softcopy" };
  const same = settingsAfterLogin(prev, { clientId: "pocip-id", email: "studio@gmail.com", scope: DRIVE_SCOPE });
  assert.equal(same.rootFolderId, "f1");
  const other = settingsAfterLogin(prev, { clientId: "pocip-id", email: "lain@gmail.com", scope: DRIVE_SCOPE });
  assert.equal(other.rootFolderId, undefined);
  assert.equal(other.email, "lain@gmail.com");
  const ignos = settingsAfterLogin({}, { clientId: "pocip-id", email: "ignos@gmail.com", scope: DRIVE_SCOPE });
  assert.equal(ignos.rootFolderId, undefined); // IGNOS moves to its own "Pocip Softcopy" folder
});

test("sign-in states are single use and expire", () => {
  let now = 1_000;
  const store = createStateStore({ ttlMs: 60_000, now: () => now });
  const a = store.issue("state-a");
  assert.equal(store.consume(a), true);
  assert.equal(store.consume(a), false); // used
  const b = store.issue("state-b");
  now += 61_000;
  assert.equal(store.consume(b), false); // expired
  assert.equal(store.consume("forged"), false);
});

test("drive settings file round-trips and tolerates a damaged file", (t) => {
  const file = path.join(tempDir(t), "data", "google-drive.json");
  assert.deepEqual(readDriveSettings(file), {});
  writeDriveSettings(file, { rootFolderId: "x" });
  assert.deepEqual(readDriveSettings(file), { rootFolderId: "x" });
  fs.writeFileSync(file, "{oops");
  assert.deepEqual(readDriveSettings(file), {});
});

test("Google's return to the kiosk is the only Drive route open without the admin PIN", () => {
  const src = fs.readFileSync(new URL("../backend/security.js", import.meta.url), "utf8");
  assert.match(src, /"GET \/gdrive\/oauth2callback"/);
  assert.doesNotMatch(src, /"POST \/gdrive\/(connect|disconnect)"/);
});
