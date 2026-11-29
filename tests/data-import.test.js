import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { importLegacyData, isEmptyDataDir, formatBytes } = require("../electron/dataImport.cjs");

function tempDir(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pocip-${name}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text = "{}") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function oldKiosk(t) {
  const old = tempDir(t, "old");
  write(path.join(old, "server.js"), "// code");
  write(path.join(old, "package.json"));
  write(path.join(old, "data/pricing.json"), '{"price":35000}');
  write(path.join(old, "data/sessions.json"), "[]");
  write(path.join(old, "storage/archive/2026-11-26/a.jpg"), "jpg-archive");
  write(path.join(old, "storage/upload_queue/s1/b.jpg"), "jpg-queue");
  write(path.join(old, "storage/camera_cache/big.raw"), "raw");
  write(path.join(old, "public/photos/p1.jpg"), "jpg");
  write(path.join(old, "public/templates/templates.json"), "[]");
  write(path.join(old, "oauth-token.json"), '{"t":1}');
  return old;
}

test("import copies data, photos, templates and Drive login, not code or caches, and reports progress", async (t) => {
  const old = oldKiosk(t);
  const data = tempDir(t, "data");
  assert.equal(isEmptyDataDir(data), true);
  const progress = [];

  const result = await importLegacyData(old, data, { onProgress: (p) => progress.push(p) });

  assert.equal(fs.readFileSync(path.join(data, "data/pricing.json"), "utf8"), '{"price":35000}');
  for (const f of ["storage/archive/2026-11-26/a.jpg", "storage/upload_queue/s1/b.jpg", "public/photos/p1.jpg", "public/templates/templates.json", "oauth-token.json"]) {
    assert.ok(fs.existsSync(path.join(data, f)), f);
  }
  for (const f of ["storage/camera_cache/big.raw", "server.js", "package.json"]) {
    assert.equal(fs.existsSync(path.join(data, f)), false, f);
  }
  // storage/upload_queue is listed on its own and inside storage/, but counted once.
  assert.equal(result.totalFiles, 7);
  assert.equal(result.copied, 7);
  const last = progress.at(-1);
  assert.deepEqual([last.files, last.totalFiles, last.bytes], [7, 7, result.totalBytes]);
  assert.equal(progress[0].files, 0);
  assert.equal(isEmptyDataDir(data), false);
});

test("a second run finishes an interrupted import: missing and half-copied files, nothing overwritten", async (t) => {
  const old = oldKiosk(t);
  const data = tempDir(t, "data");
  // State after an interruption: some files done, one left as a temp file, one changed since.
  write(path.join(data, "data/pricing.json"), '{"from":"new"}');
  write(path.join(data, "public/photos/p1.jpg.pocip-import"), "jp"); // cut off mid-copy

  const result = await importLegacyData(old, data);

  assert.equal(fs.readFileSync(path.join(data, "data/pricing.json"), "utf8"), '{"from":"new"}');
  assert.equal(fs.readFileSync(path.join(data, "public/photos/p1.jpg"), "utf8"), "jpg");
  assert.equal(fs.existsSync(path.join(data, "public/photos/p1.jpg.pocip-import")), false);
  assert.equal(result.skipped, 1);
  assert.equal(result.copied, result.totalFiles - 1);

  const again = await importLegacyData(old, data);
  assert.equal(again.copied, 0);
});

test("import refuses folders that are not a kiosk, or the data folder itself", async (t) => {
  const data = tempDir(t, "data");
  const random = tempDir(t, "random");
  await assert.rejects(importLegacyData(random, data), /bukan folder kiosk/);
  const old = oldKiosk(t);
  await assert.rejects(importLegacyData(old, path.join(old, "inside")), /tidak boleh berada di dalam/);
});

test("formatBytes uses Indonesian decimals", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1,5 KB");
  assert.equal(formatBytes(3.4 * 1024 ** 3), "3,4 GB");
});
