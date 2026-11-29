import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tar = require("tar");
const updater = require("../electron/updater.cjs");

const PLATFORM = "win32-x64";
const keys = crypto.generateKeyPairSync("ed25519");
const PUBLIC = keys.publicKey.export({ type: "spki", format: "pem" });
const PRIVATE = keys.privateKey.export({ type: "pkcs8", format: "pem" });

function tempDir(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pocip-${name}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makePayload(dir, version, extra = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "pocip-kiosk", version, ...extra }));
  fs.writeFileSync(path.join(dir, "server.js"), `// ${version}`);
  return dir;
}

function manifestFor(version, bytes, over = {}) {
  return updater.signManifest({
    version, platform: PLATFORM, file: `pocip-kiosk-${version}-${PLATFORM}.tar.gz`,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length, minShell: 1, ...over,
  }, PRIVATE);
}

/** Static file server standing in for the hosting. */
async function serve(t, root) {
  const server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/updates`;
}

async function publish(t, hostRoot, version, { tamper } = {}) {
  const src = makePayload(tempDir(t, "src"), version);
  fs.mkdirSync(path.join(src, "dist"));
  fs.writeFileSync(path.join(src, "dist", "index.html"), "<html>");
  const folder = path.join(hostRoot, "updates", PLATFORM);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `pocip-kiosk-${version}-${PLATFORM}.tar.gz`);
  await tar.c({ gzip: true, file, cwd: src, portable: true }, fs.readdirSync(src));
  const manifest = manifestFor(version, fs.readFileSync(file));
  if (tamper) fs.appendFileSync(file, "x"); // archive changed after signing
  fs.writeFileSync(path.join(folder, "latest.json"), JSON.stringify(manifest));
  return manifest;
}

test("manifest is accepted only with a valid signature for this platform and shell", () => {
  const m = manifestFor("1.2.0", Buffer.from("abc"));
  const opts = { publicKeyPem: PUBLIC, platform: PLATFORM };
  assert.equal(updater.checkManifest(m, opts), null);
  assert.match(updater.checkManifest({ ...m, version: "9.9.9" }, opts), /tanda tangan/);
  assert.match(updater.checkManifest({ ...m, sha256: "0".repeat(64) }, opts), /tanda tangan/);
  assert.match(updater.checkManifest(m, { ...opts, platform: "darwin-arm64" }), /bukan darwin-arm64/);
  const other = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  assert.match(updater.checkManifest(m, { publicKeyPem: other, platform: PLATFORM }), /tanda tangan/);
  const newer = manifestFor("1.3.0", Buffer.from("abc"), { minShell: 2 });
  assert.match(updater.checkManifest(newer, opts), /pasang ulang installer/);
  assert.match(updater.checkManifest({ ...m, file: "../evil.tar.gz" }, opts), /nama file/);
});

test("compareVersions orders numerically", () => {
  assert.ok(updater.compareVersions("1.10.0", "1.9.9") > 0);
  assert.equal(updater.compareVersions("2.0.0", "2.0.0"), 0);
  assert.ok(updater.compareVersions("1.0.1", "1.0.2") < 0);
});

test("candidates: newest ready update first, skipping bad, unfinished, older and too-new-shell ones; installer last", (t) => {
  const bundled = makePayload(tempDir(t, "bundled"), "1.0.0");
  const versions = tempDir(t, "versions");
  const ready = (v, extra) => { const d = makePayload(path.join(versions, v), v, extra); fs.writeFileSync(path.join(d, ".ready"), "{}"); return d; };
  ready("1.1.0");
  ready("1.3.0");
  updater.markBad(ready("1.4.0"), "test");
  makePayload(path.join(versions, "1.5.0"), "1.5.0"); // no .ready: download not finished
  ready("1.6.0", { pocip: { minShell: 99 } });
  ready("0.9.0");

  const list = updater.payloadCandidates({ bundledDir: bundled, versionsDir: versions });
  assert.deepEqual(list.map((p) => p.version), ["1.3.0", "1.1.0", "1.0.0"]);
  assert.equal(list.at(-1).bundled, true);

  const removed = updater.cleanupVersions(versions, "1.3.0").sort();
  assert.deepEqual(removed, ["0.9.0", "1.1.0", "1.4.0", "1.5.0"]);
  assert.deepEqual(fs.readdirSync(versions).sort(), ["1.3.0", "1.6.0", "bad-versions.json"]); // the bad list stays
});

test("checkForUpdate downloads, verifies and installs a newer signed payload once", async (t) => {
  const host = tempDir(t, "host");
  const baseUrl = await serve(t, host);
  const versionsDir = path.join(tempDir(t, "user"), "versions");
  const opts = { baseUrl, versionsDir, publicKeyPem: PUBLIC, platform: PLATFORM };

  assert.deepEqual(await updater.checkForUpdate({ ...opts, currentVersion: "1.0.0" }), { status: "none" });

  await publish(t, host, "1.1.0");
  assert.deepEqual(await updater.checkForUpdate({ ...opts, currentVersion: "1.1.0" }), { status: "current", version: "1.1.0" });
  assert.deepEqual(await updater.checkForUpdate({ ...opts, currentVersion: "1.0.0" }), { status: "installed", version: "1.1.0" });
  const dir = path.join(versionsDir, "1.1.0");
  assert.ok(fs.existsSync(path.join(dir, ".ready")));
  assert.ok(fs.existsSync(path.join(dir, "dist", "index.html")));
  assert.deepEqual(fs.readdirSync(versionsDir), ["1.1.0"]); // temp folder cleaned up

  // Already there: no second download.
  assert.deepEqual(await updater.checkForUpdate({ ...opts, currentVersion: "1.0.0" }), { status: "installed", version: "1.1.0" });
});

test("checkForUpdate refuses a changed archive or an unsigned manifest and installs nothing", async (t) => {
  const host = tempDir(t, "host");
  const baseUrl = await serve(t, host);
  const versionsDir = path.join(tempDir(t, "user"), "versions");
  const opts = { baseUrl, versionsDir, publicKeyPem: PUBLIC, platform: PLATFORM, currentVersion: "1.0.0" };

  await publish(t, host, "1.2.0", { tamper: true });
  await assert.rejects(updater.checkForUpdate(opts), /tidak cocok|melebihi/);
  assert.equal(fs.existsSync(path.join(versionsDir, "1.2.0")), false);

  const m = await publish(t, host, "1.3.0");
  fs.writeFileSync(path.join(host, "updates", PLATFORM, "latest.json"), JSON.stringify({ ...m, signature: "" }));
  const result = await updater.checkForUpdate(opts);
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /tanda tangan/);
  assert.equal(fs.existsSync(path.join(versionsDir, "1.3.0")), false);
});

test("a version that failed here is never downloaded or tried again, even after its folder is cleaned up", async (t) => {
  const host = tempDir(t, "host");
  const baseUrl = await serve(t, host);
  const bundled = makePayload(tempDir(t, "bundled"), "1.0.0");
  const versionsDir = path.join(tempDir(t, "user"), "versions");
  const opts = { baseUrl, versionsDir, publicKeyPem: PUBLIC, platform: PLATFORM, currentVersion: "1.0.0" };

  await publish(t, host, "1.2.0");
  assert.equal((await updater.checkForUpdate(opts)).status, "installed");
  updater.markBad(path.join(versionsDir, "1.2.0"), "tidak menyala");
  updater.cleanupVersions(versionsDir, "1.0.0");
  assert.equal(fs.existsSync(path.join(versionsDir, "1.2.0")), false);
  assert.deepEqual(updater.badVersions(versionsDir), ["1.2.0"]);

  const again = await updater.checkForUpdate(opts);
  assert.equal(again.status, "skipped");
  assert.equal(fs.existsSync(path.join(versionsDir, "1.2.0")), false);
  assert.deepEqual(updater.payloadCandidates({ bundledDir: bundled, versionsDir }).map((p) => p.version), ["1.0.0"]);

  // A fixed release with a new number goes through.
  await publish(t, host, "1.2.1");
  assert.equal((await updater.checkForUpdate(opts)).status, "installed");
});
