import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTill, tillLate } from "../backend/till.js";
import { staffMayCall } from "../backend/security.js";

/** A till with a small stand-in for the owner server (its rules are tested there). */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "till-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const web = { up: true, status: 200, shift: null, last: null, events: [], answer: () => "ok", totals: { expected: 250000 }, calls: [] };
  const clock = { at: Date.parse("2026-12-29T01:00:00Z") };
  let config = { url: "https://panel.test", token: "ign_a" };
  const fetchImpl = async (url, o) => {
    if (!web.up) throw new Error("mati");
    web.calls.push(`${o.method} ${url.replace("https://panel.test/api/v1", "")}`);
    if (web.status !== 200) return { status: web.status, json: async () => ({}) };
    if (url.endsWith("/expected")) return { status: 200, json: async () => ({ success: true, shift: web.shift?.id, totals: web.totals }) };
    const results = {};
    for (const e of o.body ? JSON.parse(o.body).events : []) {
      results[e.id] = web.answer(e);
      if (results[e.id] !== "ok") continue;
      web.events.push(e);
      if (e.type === "open") web.shift = { id: e.id, at: e.at, by: e.by, booth: "Booth 1", amount: e.amount, moves: [] };
      if (e.type === "move") web.shift.moves.push(e);
      if (e.type === "close") { web.last = { at: e.at, by: e.by, left: e.left }; web.shift = null; }
    }
    return { status: 200, json: async () => ({ success: true, results, shift: web.shift, last: web.last }) };
  };
  const sent = [];
  const make = () => createTill({ file: path.join(dir, "till.json"), getConfig: () => config, getBooth: () => "Booth 1", sendSales: async () => { sent.push(web.calls.length); }, fetchImpl,
    now: () => new Date((clock.at += 60_000)), log: { warn() {}, error() {} } });
  return { till: make(), again: make, web, sent, use: (c) => { config = c; } };
}

test("a day: open, cash out, count twice, close", async (t) => {
  const { till, web, sent } = setup(t);
  assert.equal(till.status().available, false);
  assert.equal((await till.refresh()).available, true);
  await assert.rejects(till.move({ by: "Rani", kind: "out", amount: 5000, reason: "Beli es" }), /belum dibuka/);
  await assert.rejects(till.open({ by: " ", amount: 1 }), /nama staf/);
  await assert.rejects(till.open({ by: "Rani", amount: 1.5 }), /belum benar/);
  const opened = await till.open({ by: "Rani", amount: 200000 });
  assert.deepEqual([opened.shift.by, opened.shift.amount, opened.waiting, opened.names], ["Rani", 200000, 0, ["Rani"]]);
  await assert.rejects(till.open({ by: "Budi", amount: 1 }), /sudah dibuka/);
  await assert.rejects(till.move({ by: "Rani", kind: "out", amount: 0, reason: "Beli es" }), /Isi jumlahnya/);
  await assert.rejects(till.move({ by: "Rani", kind: "out", amount: 5000, reason: " " }), /keterangannya/);
  assert.equal((await till.move({ by: "budi", kind: "out", amount: 5000, reason: "Beli es" })).shift.moves.length, 1);

  assert.deepEqual(await till.check({ counted: 240000 }), { totals: { expected: 250000 } });
  assert.equal(sent.length, 1, "this computer's newest payments go first");
  await till.check({ counted: 245000 });
  await assert.rejects(till.close({ by: "Budi", counted: 245000, left: 245001 }), /lebih besar/);
  const closed = await till.close({ by: "Budi", counted: 245000, left: 200000, note: "Kurang kembalian" });
  assert.deepEqual([closed.shift, closed.last.left, closed.names], [null, 200000, ["Budi", "Rani"]]);
  const e = web.events.at(-1);
  assert.deepEqual([e.type, e.counted, e.firstCounted, e.left, e.note], ["close", 245000, 240000, 200000, "Kurang kembalian"]);
});

test("staff never learn what should be in the drawer", async (t) => {
  const { till, web, sent } = setup(t);
  await till.open({ by: "Rani", amount: 200000 });
  assert.deepEqual(await till.check({ counted: 240000 }, { reveal: false }), { totals: null, hidden: true });
  assert.deepEqual([sent.length, web.calls.some((c) => c.includes("expected"))], [1, false], "payments still go first; the amount is not even asked");
  web.up = false;
  assert.deepEqual(await till.check({ counted: 245000 }, { reveal: false }), { totals: null, hidden: true }, "the same answer without internet");
  web.up = true;
  await till.close({ by: "Rani", counted: 245000, left: 200000 });
  assert.equal(web.events.at(-1).firstCounted, 240000, "the owner still sees a changed count");
});

test("without internet everything is kept, also over a restart, and sent in order later", async (t) => {
  const { till, again, web } = setup(t);
  await till.refresh();
  web.up = false;
  const opened = await till.open({ by: "Rani", amount: 100000 });
  assert.deepEqual([opened.available, opened.offline, opened.waiting, opened.shift.amount], [true, true, 1, 100000]);
  await till.move({ by: "Rani", kind: "in", amount: 50000, reason: "Uang susuk" });
  assert.deepEqual(await till.check({ counted: 150000 }), { totals: null });
  const later = again();
  assert.equal(later.status().shift.moves[0].amount, 50000);
  const closed = await later.close({ by: "Rani", counted: 150000, left: 100000 });
  assert.deepEqual([closed.shift, closed.last.left, closed.waiting], [null, 100000, 3]);
  assert.equal(later.waiting(), true);
  web.up = true;
  assert.deepEqual([(await later.refresh()).waiting, web.events.map((e) => e.type)], [0, ["open", "move", "close"]]);
  assert.equal(new Set(web.events.slice(1).map((e) => e.shift)).size, 1);
  assert.equal("firstCounted" in web.events[2], false, "counted once");
});

test("another booth was first: staff hear it, at once or later", async (t) => {
  const { till, web } = setup(t);
  await till.refresh();
  web.answer = (e) => (e.type === "open" ? "already_open" : "ok");
  web.shift = { id: "lain", at: "2026-12-29T01:00:00Z", by: "Budi", booth: "Booth 2", amount: 300000, moves: [] };
  await assert.rejects(till.open({ by: "Rani", amount: 100000 }), (err) => err.status === 409 && /sudah dibuka Budi di komputer lain/.test(err.message));
  assert.deepEqual([till.status().shift.by, till.status().waiting, till.status().notice], ["Budi", 0, null]);

  web.shift = null; await till.refresh();
  web.up = false;
  await till.open({ by: "Rani", amount: 100000 });
  web.up = true;
  web.shift = { id: "lain", at: "2026-12-29T01:00:00Z", by: "Budi", booth: "Booth 2", amount: 300000, moves: [] };
  assert.match((await till.refresh()).notice, /sudah dibuka Budi/);
  assert.equal(till.dismiss().notice, null);
});

test("an older owner server has no drawer, and another branch starts empty", async (t) => {
  const { till, web, use } = setup(t);
  web.status = 404;
  assert.equal((await till.refresh()).available, false);
  web.status = 200;
  await till.open({ by: "Rani", amount: 100000 });
  web.status = 500;
  assert.deepEqual([(await till.refresh()).available, till.status().offline, till.status().shift.amount], [true, true, 100000]);
  use({ url: "https://panel.test", token: "ign_b" });
  assert.deepEqual([till.status().available, till.status().shift], [false, null]);
  use(null);
  assert.deepEqual([(await till.refresh()).available, till.waiting()], [false, false]);
});

test("staff are reminded from closing time on, and the next day", async (t) => {
  const at = new Date(2026, 11, 29, 9, 0), day = (h, m = 0, d = 29) => new Date(2026, 11, d, h, m);
  const shift = { at: at.toISOString(), closes: day(21).toISOString() };
  assert.deepEqual([tillLate(null, at), tillLate(shift, day(20, 59)), tillLate(shift, day(21)), tillLate(shift, day(8, 0, 30))], [null, null, "today", "earlier"]);
  assert.equal(tillLate({ at: shift.at }, day(23)), null, "opened without internet, or an older owner server");

  const { till, web } = setup(t);
  web.shift = { id: "a", at: "2026-12-29T00:30:00Z", closes: "2026-12-29T00:45:00Z", by: "Rani", booth: null, amount: 0, moves: [] };
  assert.equal((await till.refresh()).late, "today");
  assert.equal((await till.close({ by: "Rani", counted: 0, left: 0 })).late, null);
});

test("staff may count the drawer", () => {
  for (const r of ["GET /till", "POST /till/open", "POST /till/move", "POST /till/check", "POST /till/close"]) assert.equal(staffMayCall(r), true, r);
  assert.equal(staffMayCall("POST /till/hapus"), false);
});
