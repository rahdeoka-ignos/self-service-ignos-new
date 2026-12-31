import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createKeepsakes, hasKeepsake, KEEP_DAYS, PAGE } from "../backend/keepsake.js";
import { createWebBooking } from "../backend/webBooking.js";
import { BILL_ACTIONS } from "../backend/boothDesk.js";

sharp.cache(false);
const ID = (n) => `KIOSK-00000000-0000-4000-8000-00000000000${n}`;
const paid = (token, status = "sent") => ({ status, body: { token } });

async function setup(t, { count = 3, answers = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-kenangan-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const photos = path.join(root, "sesi"), dir = path.join(root, "keepsakes");
  fs.mkdirSync(photos);
  for (let n = 1; n <= count; n++) {
    await sharp({ create: { width: n === 1 ? 3000 : 300, height: n === 1 ? 2000 : 200, channels: 3, background: { r: 20 * n % 255, g: 90, b: 60 } } }).withExif({ IFD0: { Make: "KAMERA-RAHASIA" } }).jpeg().toFile(path.join(photos, `DSC${n}.JPG`));
  }
  fs.writeFileSync(path.join(photos, "cetak.jpg"), "x");
  fs.writeFileSync(path.join(photos, "session_info.json"), JSON.stringify({ printFiles: ["cetak.jpg"] }));
  const sessions = [{ id: ID(1), source: "kiosk" }], asked = [];
  let clock = Date.now(), open = true;
  const keepsakes = createKeepsakes({ dir, photosDir: () => photos, getSessions: () => sessions, updateSession: (id, c) => Object.assign(sessions.find((s) => s.id === id), c),
    send: async (body) => { asked.push(body); return answers.length ? answers.shift() : "saved"; }, isOpen: () => open, now: () => clock, log: { error() {} } });
  return { keepsakes, sessions, session: sessions[0], asked, photos, dir, later: (ms) => { clock += ms; }, settled: () => { open = false; } };
}

test("Pas Foto, add-ons, additions and visits without a card have no keepsake", () => {
  const s = { source: "kiosk", serviceId: "photo-box" }, services = [{ id: "photo-box", kind: "photo" }, { id: "pf", kind: "pasfoto" }];
  assert.equal(hasKeepsake(s, services), true);
  assert.equal(hasKeepsake({ ...s, member: { state: "ask" } }, services), true);
  for (const no of [{ addonsOnly: true }, { extraOf: ID(2) }, { serviceId: "pf" }, { booking: { kind: "pasfoto" } }, { member: { state: "none" } }, { member: { state: "off" } }, { source: "cashier" }]) assert.equal(hasKeepsake({ ...s, ...no }, services), false, JSON.stringify(no));
});

test("staff see the camera photos page by page, without the prints", async (t) => {
  const w = await setup(t, { count: PAGE + 2 });
  const first = await w.keepsakes.page(w.session);
  assert.deepEqual([first.photos.length, first.total, first.next], [PAGE, PAGE + 2, PAGE]);
  assert.match(first.photos[0].image, /^data:image\/webp;base64,/);
  const last = await w.keepsakes.page(w.session, first.next);
  assert.deepEqual([last.photos.map((p) => p.name), last.next], [["DSC13.JPG", "DSC14.JPG"], null]);
});

test("a small copy without camera data waits for the receipt", async (t) => {
  const w = await setup(t);
  const original = fs.readFileSync(path.join(w.photos, "DSC1.JPG"));
  await w.keepsakes.choose(w.session, "DSC1.JPG");
  assert.deepEqual([w.session.keepsake.state, w.asked.length], ["waiting", 0]);
  w.session.payment = paid("a", "pending");
  await w.keepsakes.process();
  assert.equal(w.asked.length, 0);
  w.session.payment = paid("a");
  await w.keepsakes.process();
  assert.deepEqual([w.asked[0].token, w.session.keepsake.state], ["a", "saved"]);
  const sent = Buffer.from(w.asked[0].photo, "base64"), meta = await sharp(sent).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], ["webp", 1920, 1280, undefined]);
  assert.equal(sent.includes("KAMERA-RAHASIA"), false);
  assert.deepEqual(fs.readFileSync(path.join(w.photos, "DSC1.JPG")), original);
  await w.keepsakes.process();
  assert.equal(w.asked.length, 1);
});

test("only a photo of this session can be chosen", async (t) => {
  const w = await setup(t);
  for (const bad of ["cetak.jpg", "../sesi/DSC1.JPG", "session_info.json", ""]) await assert.rejects(w.keepsakes.choose(w.session, bad), /sudah tidak ada/);
  fs.writeFileSync(path.join(w.photos, "rusak.jpg"), "bukan foto");
  await assert.rejects(w.keepsakes.choose(w.session, "rusak.jpg"), /tidak bisa dibaca/);
  assert.equal(w.session.keepsake, undefined);
  assert.equal((await w.keepsakes.page(w.session)).photos.some((p) => p.name === "rusak.jpg"), false);
});

test("another photo, and another receipt after a cancelled one, are sent again", async (t) => {
  const w = await setup(t);
  w.session.payment = paid("a");
  await w.keepsakes.choose(w.session, "DSC1.JPG");
  await w.keepsakes.choose(w.session, "DSC2.JPG");
  assert.equal(w.asked.length, 2);
  assert.notEqual(w.asked[0].photo, w.asked[1].photo);
  assert.equal(w.keepsakes.stateOf(w.session), "saved");
  delete w.session.payment;
  assert.equal(w.keepsakes.stateOf(w.session), "waiting");
  await w.keepsakes.process();
  assert.equal(w.asked.length, 2);
  fs.rmSync(w.photos, { recursive: true }); // the originals may be gone by then
  w.session.payment = paid("b");
  await w.keepsakes.process();
  assert.deepEqual([w.asked[2].token, w.asked[2].photo], ["b", w.asked[1].photo]);
});

test("offline is tried again, 'not yet' only after a while, and a booking settled in the web counts too", async (t) => {
  const w = await setup(t, { answers: [null, "wait", "saved"] });
  w.session.booking = { id: 7 };
  await w.keepsakes.choose(w.session, "DSC2.JPG");
  assert.equal(w.asked.length, 0);
  w.settled();
  await w.keepsakes.process();
  await w.keepsakes.process();
  await w.keepsakes.process();
  assert.deepEqual([w.asked.length, w.asked[1].booking, w.session.keepsake.state], [2, 7, "waiting"]);
  w.later(11 * 60_000);
  await w.keepsakes.process();
  assert.deepEqual([w.asked.length, w.session.keepsake.state], [3, "saved"]);
});

test("copies do not stay on the computer", async (t) => {
  const w = await setup(t);
  await w.keepsakes.choose(w.session, "DSC2.JPG");
  assert.equal(fs.readdirSync(w.dir).length, 1);
  w.later((KEEP_DAYS + 1) * 86_400_000);
  await w.keepsakes.process();
  assert.deepEqual(fs.readdirSync(w.dir), []);
});

test("the web says whether the program runs, and an older web gets no photos", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-kenangan-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const answers = [{ status: 200, body: { bookings: [] } }, { status: 200, body: { bookings: [], member: true } }, { status: 200, body: { state: "saved" } }, { status: 200, body: { state: "wait" } }, { status: 404, body: null }, { status: 500, body: null }, { status: 422, body: { error: "rusak" } }, new Error("offline")];
  const web = createWebBooking({ file: path.join(root, "w.json"), getLink: () => ({ site: "https://booking.test", key: `pkk_${"a".repeat(40)}` }), getBranch: () => "tabanan", getSessions: () => [], updateSession() {}, log: { warn() {}, error() {} },
    fetchImpl: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return { status: a.status, json: async () => a.body }; } });
  assert.equal(web.memberRuns(), false);
  await web.refresh();
  assert.equal(web.memberRuns(), false);
  await web.refresh();
  assert.equal(web.memberRuns(), true);
  const said = [];
  for (let n = 0; n < 6; n++) said.push(await web.sendKeepsake({ token: "a", photo: "x" }));
  assert.deepEqual(said, ["saved", "wait", null, null, "none", null]);
  assert.ok(["photos", "keepsake"].every((a) => BILL_ACTIONS.includes(a)));
});
