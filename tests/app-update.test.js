import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readAppUpdateStatus, requestAppUpdate } from "../backend/appUpdate.js";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "app-update-"));

test("a browser setup has no updates, only its version", () => {
  assert.deepEqual(readAppUpdateStatus({ desktop: false, appVersion: "1.0.6", file: path.join(dir(), "x.json") }), {
    desktop: false, appVersion: "1.0.6", shellReady: false, updatesOn: false,
  });
});

test("a desktop app with an older shell writes no status: it still updates, it cannot report", () => {
  const status = readAppUpdateStatus({ desktop: true, appVersion: "1.0.6", file: path.join(dir(), "missing.json") });
  assert.equal(status.desktop, true);
  assert.equal(status.shellReady, false);
  assert.equal(status.updatesOn, false);
});

test("the shell's status file is passed on, with safe defaults", () => {
  const file = path.join(dir(), "status.json");
  fs.writeFileSync(file, JSON.stringify({
    updatesOn: true, running: "1.0.7", bundled: false, pending: "1.0.8", checking: false,
    lastCheckAt: "2026-12-03T05:00:00Z", lastResult: { status: "installed", version: "1.0.8" }, lastError: null,
  }));
  const status = readAppUpdateStatus({ desktop: true, appVersion: "1.0.7", file });
  assert.equal(status.shellReady, true);
  assert.equal(status.pending, "1.0.8");
  assert.deepEqual(status.lastResult, { status: "installed", version: "1.0.8" });
  assert.deepEqual(status.nightHours, [2, 5]);
  assert.equal(status.everyHours, 6);

  fs.writeFileSync(file, "{ half written");
  assert.equal(readAppUpdateStatus({ desktop: true, appVersion: "1.0.7", file }).shellReady, false);
});

test("a request is a small file the shell picks up; unknown actions are refused", () => {
  const file = path.join(dir(), "request.json");
  requestAppUpdate("apply", { file, now: () => Date.parse("2026-12-03T05:00:00Z") });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { action: "apply", at: "2026-12-03T05:00:00.000Z" });
  assert.throws(() => requestAppUpdate("rm -rf", { file }), /tidak dikenal/);
});
