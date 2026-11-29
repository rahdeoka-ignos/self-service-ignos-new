import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { importLegacyData, isEmptyDataDir } = require("../electron/dataImport.cjs");

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `pocip-${name}-`));
}

function write(file, text = "{}") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test("importing an old kiosk folder copies data, photos, templates and Drive login, not code or caches", async (t) => {
  const old = tempDir("old");
  const data = tempDir("data");
  t.after(() => { fs.rmSync(old, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); });
  write(path.join(old, "server.js"), "// code");
  write(path.join(old, "data/pricing.json"), '{"price":35000}');
  write(path.join(old, "data/sessions.json"), "[]");
  write(path.join(old, "storage/archive/2026-11-26/a.jpg"), "jpg");
  write(path.join(old, "storage/camera_cache/big.raw"), "raw");
  write(path.join(old, "public/photos/p1.jpg"), "jpg");
  write(path.join(old, "public/templates/templates.json"), "[]");
  write(path.join(old, "oauth-token.json"), '{"t":1}');
  write(path.join(old, "package.json"));
  assert.equal(isEmptyDataDir(data), true);

  const copied = await importLegacyData(old, data);

  assert.ok(copied.includes("data") && copied.includes("oauth-token.json"));
  assert.equal(fs.readFileSync(path.join(data, "data/pricing.json"), "utf8"), '{"price":35000}');
  assert.ok(fs.existsSync(path.join(data, "storage/archive/2026-11-26/a.jpg")));
  assert.ok(fs.existsSync(path.join(data, "public/photos/p1.jpg")));
  assert.ok(fs.existsSync(path.join(data, "oauth-token.json")));
  assert.equal(fs.existsSync(path.join(data, "storage/camera_cache/big.raw")), false);
  assert.equal(fs.existsSync(path.join(data, "server.js")), false);
  assert.equal(fs.existsSync(path.join(data, "package.json")), false);
  assert.equal(isEmptyDataDir(data), false);
});

test("import keeps files already in the data folder and refuses folders that are not a kiosk", async (t) => {
  const old = tempDir("old");
  const data = tempDir("data");
  t.after(() => { fs.rmSync(old, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); });
  write(path.join(old, "server.js"), "// code");
  write(path.join(old, "data/pricing.json"), '{"from":"old"}');
  write(path.join(data, "data/pricing.json"), '{"from":"new"}');

  await importLegacyData(old, data);
  assert.equal(fs.readFileSync(path.join(data, "data/pricing.json"), "utf8"), '{"from":"new"}');

  const random = tempDir("random");
  t.after(() => fs.rmSync(random, { recursive: true, force: true }));
  await assert.rejects(importLegacyData(random, data), /bukan folder kiosk/);
});
