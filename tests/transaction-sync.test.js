import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTransaction, cleanInstagram, cleanPhone, createTransactionSync, startTransactionSync, targetOf, BATCH_SIZE, SYNC_DAYS } from "../backend/transactionSync.js";

const NOW = Date.parse("2026-12-03T07:00:00Z");
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tx-sync-")), "state.json");
const kiosk = (over = {}) => ({
  id: "KIOSK-1", timestamp: "2026-12-03T05:00:00Z", source: "kiosk", customerName: "Dewa", customerPhone: "6281234567890",
  peopleCount: 3, joinedBonus: true, makeStory: false, softcopyType: "paid", softcopyCharge: 25000,
  prints: { regular: 3, bonus: 3, total: 6 }, a4Count: 1, miscAddons: [{ name: "Keychain", qty: 2, price: 15000, photoUrl: "data:image/png;base64,AAAA" }],
  basePrice: 60000, totalAddonsPrice: 30000, totalPrice: 115000, driveStatus: "ready", driveWebViewLink: "https://drive.google.com/x",
  files: ["a.jpg"], stagingDir: "KIOSK-1", ...over,
});

test("a session becomes the record the server expects, without photos or local paths", () => {
  const tx = buildTransaction(kiosk(), { booth: "Booth 1" });
  assert.deepEqual(tx, {
    id: "KIOSK-1", timestamp: "2026-12-03T05:00:00Z", booth: "Booth 1", source: "kiosk", customerName: "Dewa", customerPhone: "6281234567890",
    peopleCount: 3, coupleMode: false, joinedBonus: true, softcopyType: "paid", softcopyCharge: 25000,
    prints: { regular: 3, bonus: 3 }, a4Count: 1, addons: [{ name: "Keychain", qty: 2, price: 15000 }],
    basePrice: 60000, addonsTotal: 30000, totalPrice: 115000, paymentMethod: null, driveStatus: "waiting", driveLink: "https://drive.google.com/x",
  });
  const cashier = buildTransaction({ id: "SES-1", timestamp: "2026-12-03T05:00:00Z", source: "cashier", customerName: "Budi", customerPhone: "0812 3456 7890", paymentMethod: "cash", totalPrice: 50000 });
  assert.equal(cashier.customerPhone, "6281234567890");
  assert.equal(cashier.softcopyType, null);
  assert.equal(cashier.driveStatus, null);
  assert.equal(buildTransaction(kiosk({ customerName: "Customer" })).customerName, null);
  assert.equal(cleanPhone("021-555"), null);
});

test("a session \"hanya add-on\" is sent with 0 people", () => {
  const addonOnly = kiosk({ addonsOnly: true, peopleCount: 0, joinedBonus: false, softcopyType: "none", prints: { regular: 0, bonus: 0, total: 0 } });
  assert.equal(buildTransaction(addonOnly).peopleCount, 0);
  // Sessions saved without a count still mean one person.
  assert.equal(buildTransaction(kiosk({ peopleCount: undefined })).peopleCount, 1);
  assert.equal(buildTransaction(kiosk({ peopleCount: 4 })).peopleCount, 4);
});

test("the free softcopy (Story) carries the customer's Instagram usernames", () => {
  const story = kiosk({ makeStory: true, softcopyType: "story_free", softcopyCharge: 0, instagramUsernames: ["@dewa.ayu", " Budi_99 ", "", "dewa.ayu"] });
  assert.deepEqual(buildTransaction(story).instagramUsernames, ["dewa.ayu", "Budi_99"]);
  // Paid softcopy or no usernames: no field at all, so records already sent keep their hash.
  assert.equal("instagramUsernames" in buildTransaction(kiosk({ instagramUsernames: ["dewa"] })), false);
  assert.equal("instagramUsernames" in buildTransaction(kiosk({ makeStory: true, softcopyType: "story_free" })), false);
  assert.equal("instagramUsernames" in buildTransaction({ ...kiosk(), source: "cashier", instagramUsernames: ["x"] }), false);
});

test("Instagram usernames are trimmed, de-duplicated and capped", () => {
  assert.deepEqual(cleanInstagram(["@@Kak.Dewa", "kak.dewa", 5, null, "a\u0000b"]), ["Kak.Dewa", "ab"]);
  assert.deepEqual(cleanInstagram("dewa"), []);
  assert.equal(cleanInstagram(Array.from({ length: 15 }, (_, i) => `u${i}`)).length, 10);
  assert.equal(cleanInstagram(["x".repeat(60)])[0].length, 40);
});

test("only new or changed sessions are sent, deleted ones are reported once", () => {
  const sync = createTransactionSync(tmp(), { now: () => NOW });
  const sessions = [kiosk(), kiosk({ id: "KIOSK-2" }), kiosk({ id: "OLD", timestamp: new Date(NOW - (SYNC_DAYS + 1) * 86_400_000).toISOString() })];
  let batch = sync.pending(sessions, { booth: "Booth 1" });
  assert.deepEqual(batch.changed.map((c) => c.tx.id), ["KIOSK-1", "KIOSK-2"]); // too old: not sent
  sync.markSent(batch);
  assert.equal(sync.pending(sessions, { booth: "Booth 1" }).changed.length, 0);

  sessions[0] = kiosk({ driveStatus: "uploaded", paymentMethod: "qris" }); // upload done, payment recorded
  batch = sync.pending(sessions, { booth: "Booth 1" });
  assert.deepEqual(batch.changed.map((c) => [c.tx.id, c.tx.driveStatus, c.tx.paymentMethod]), [["KIOSK-1", "uploaded", "qris"]]);
  sync.markSent(batch);

  sessions.splice(1, 1); // KIOSK-2 deleted on the kiosk
  batch = sync.pending(sessions, { booth: "Booth 1" });
  assert.deepEqual([batch.changed.length, batch.deleted], [0, ["KIOSK-2"]]);
  sync.markSent(batch);
  assert.deepEqual(sync.pending(sessions, { booth: "Booth 1" }).deleted, []);
});

test("moving to another server (or a new branch token) sends every session again", () => {
  const file = tmp();
  const sync = createTransactionSync(file, { now: () => NOW });
  const sessions = [kiosk(), kiosk({ id: "KIOSK-2" })];
  const local = targetOf({ url: "http://localhost:8000/", token: "dev" });
  const online = targetOf({ url: "https://notif.example.com", token: "prod" });
  assert.equal(local, targetOf({ url: "http://localhost:8000", token: "dev" })); // trailing slash does not matter
  sync.markSent(sync.pending(sessions, { target: local }));
  assert.equal(sync.pending(sessions, { target: local }).changed.length, 0);

  const batch = sync.pending(sessions, { target: online });
  assert.deepEqual([batch.changed.map((c) => c.tx.id), batch.deleted], [["KIOSK-1", "KIOSK-2"], []]);
  sync.markSent(batch);
  assert.equal(sync.pending(sessions, { target: online }).changed.length, 0);
  assert.ok(!fs.readFileSync(file, "utf8").includes("prod")); // the token itself is never stored

  // state written before targets existed belongs to no server: sent again once
  fs.writeFileSync(file, JSON.stringify({ sent: { "KIOSK-1": "x", "KIOSK-2": "y" } }));
  assert.equal(sync.pending(sessions, { target: online }).changed.length, 2);
});

test("the runner sends batches until done, keeps state only after the server accepts", async () => {
  const sessions = Array.from({ length: BATCH_SIZE + 5 }, (_, i) => kiosk({ id: `K-${i}` }));
  const sync = createTransactionSync(tmp(), { now: () => NOW });
  const sent = [];
  let fail = true;
  const send = async ({ config, transactions }) => {
    assert.equal(config.token, "tok");
    if (fail) throw new Error("offline");
    sent.push(transactions.length);
  };
  const logs = [];
  const runner = startTransactionSync({
    sync, getConfig: () => ({ url: "https://notif.test", token: "tok" }), getSessions: () => sessions, getBooth: () => "Booth 1",
    send, setRepeat: () => 0, log: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
  });
  await runner.runNow();
  assert.match(logs[0], /offline/);
  assert.equal(sync.pending(sessions).changed.length, BATCH_SIZE); // nothing marked as sent

  fail = false;
  await runner.runNow();
  assert.deepEqual(sent, [BATCH_SIZE, 5]);
  const target = targetOf({ url: "https://notif.test", token: "tok" });
  assert.equal(sync.pending(sessions, { booth: "Booth 1", target }).changed.length, 0);
  assert.match(logs.at(-1), /kembali normal/);
});

test("without a server connection nothing is sent", async () => {
  let called = false;
  const runner = startTransactionSync({
    sync: createTransactionSync(tmp()), getConfig: () => null, getSessions: () => [kiosk()], getBooth: () => "x",
    send: async () => { called = true; }, setRepeat: () => 0,
  });
  await runner.runNow();
  assert.equal(called, false);
});

test("a payment that was taken back is told to the owner, other records keep their hash", () => {
  const s = { id: "KIOSK-1", timestamp: "2026-12-28T06:00:00Z", source: "kiosk", totalPrice: 80000 };
  assert.equal("paymentVoids" in buildTransaction(s), false);
  const tx = buildTransaction({ ...s, paymentVoids: [{ token: "rahasia", number: "K", at: "2026-12-28T06:10:00Z", method: "cash", amount: 80000, reason: "Salah", web: "none" }] });
  assert.deepEqual(tx.paymentVoids, [{ at: "2026-12-28T06:10:00Z", method: "cash", amount: 80000, reason: "Salah" }]);
  // When the money changed hands, for the cash drawer.
  assert.equal("paidAt" in tx, false);
  const paid = buildTransaction({ ...s, payment: { method: "cash", amount: 80000, paidAt: "2026-12-28T06:20:00Z" }, paymentVoids: [{ at: "2026-12-28T06:10:00Z", paidAt: "2026-12-28T06:05:00Z", method: "cash", amount: 80000, reason: "Salah" }] });
  assert.deepEqual([paid.paidAt, paid.paymentVoids[0].paidAt], ["2026-12-28T06:20:00Z", "2026-12-28T06:05:00Z"]);
  assert.equal(tx.paymentMethod, null);
});
