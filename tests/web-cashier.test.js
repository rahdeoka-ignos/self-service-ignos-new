import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createConfigSync, webCashier } from "../backend/configSync.js";

test("the kiosk knows when money is recorded in the booking web", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-cashier-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sync = createConfigSync({ stateFile: path.join(dir, "state.json"), docs: {}, assets: { has: () => false }, log: { log() {} } });
  const from = (extra) => sync.syncOnce({ get: async () => ({ docs: {}, assets: [], ...extra }) });
  assert.equal(sync.webCashier(), null);
  await from({ receipts: { web: true, site: "https://booking.test" } });
  assert.deepEqual(sync.webCashier(), { site: "https://booking.test" });
  await from({}); // an older panel says nothing
  assert.deepEqual(sync.webCashier(), { site: "https://booking.test" });
  await from({ receipts: { web: false, site: "https://booking.test" } });
  assert.equal(sync.webCashier(), null);
  assert.deepEqual(webCashier({ web: true, site: "javascript:alert(1)" }), { site: "" });
});
