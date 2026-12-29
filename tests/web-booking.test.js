import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { webBookingLink, cleanBooking, bookingPatch, sessionBill, buildPayment, publicPayment, receiptMessage, createWebBooking, createPayTickets } from "../backend/webBooking.js";
import { priceKioskSession } from "../backend/pricing.js";
import { createConfigSync } from "../backend/configSync.js";
import { createCurrentCustomer } from "../backend/sessionCustomer.js";
import { createPhotoInbox } from "../backend/photoSend.js";
import { createAdminSessions, staffMayCall } from "../backend/security.js";

const KEY = `pkk_${"a".repeat(40)}`;
const LINK = { site: "https://booking.test", key: KEY };
const pricing = {
  session: { basePrice: 80000, includedPeople: 2, extraPersonPrice: 15000, softcopyCharge: 25000 }, prints: { print4rPrice: 10000, printA4Price: 20000 },
  keychains: [{ id: "kc", name: "Keychain", price: 15000 }], idCards: [], addons: [],
  services: [{ id: "paket-16", name: "Pas Foto", kind: "pasfoto", basePrice: 50000, includedPeople: 1, extraPersonPrice: 0, maxPeople: 1, sheets: 1, sheetPrice: 10000 }],
};
const raw = (with_ = {}) => ({ id: 7, time: "10.00", name: "Dewi Lestari", service: "Photobox", product: "Lift", room: "Bilik 1", kioskService: "photo-box", kind: "photo", people: 2, counted: 2, maxPeople: 6,
  personPrice: 20000, total: 70000, paid: 35000, items: [{ name: "Lift", qty: 1, price: 70000 }], sheets: 0, sheetPrice: 0, notes: [], webOnly: false, ...with_ });
const session = (body, booking = null) => {
  const p = priceKioskSession({ peopleCount: 2, makeStory: true, miscAddons: [], ...body }, pricing, false, booking);
  return { id: "KIOSK-1", source: "kiosk", timestamp: new Date().toISOString(), branchId: "tabanan", customerName: "Dewi", serviceId: p.serviceId, serviceName: p.serviceName, peopleCount: p.peopleCount, addonsOnly: p.addonsOnly,
    a4Count: body?.a4Count || 0, miscAddons: p.miscAddons, basePrice: p.basePrice, walkInPrice: p.walkInPrice, pasfotoSheets: p.pasfotoSheets, softcopyCharge: p.softcopyTotal,
    totalAddonsPrice: p.addonsTotal + p.a4Total, totalPrice: p.totalPrice, ...(booking ? { booking } : {}) };
};
const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-booking-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test("the kiosk takes the booking web's key only over https (or this computer) and only while it records the money", () => {
  assert.deepEqual(webBookingLink({ web: true, site: "https://booking.test/", key: KEY }), LINK);
  assert.deepEqual(webBookingLink({ web: true, site: "http://localhost:8100", key: KEY }), { site: "http://localhost:8100", key: KEY });
  for (const bad of [null, { web: false, ...LINK }, { web: true, site: "http://booking.test", key: KEY }, { web: true, site: "https://booking.test" }, { web: true, site: "https://booking.test", key: "pkk_x" }, { web: true, site: "http://localhost.evil.test", key: KEY }]) {
    assert.equal(webBookingLink(bad), null);
  }
});

test("config sync keeps the key for the server only", async (t) => {
  const file = path.join(tmp(t), "state.json");
  const sync = createConfigSync({ stateFile: file, docs: {}, assets: {}, log: { log() {} } });
  await sync.syncOnce({ get: async () => ({ docs: {}, receipts: { web: true, ...LINK } }) });
  assert.deepEqual(sync.webBooking(), LINK);
  assert.deepEqual(sync.webCashier(), { site: LINK.site });
  await sync.syncOnce({ get: async () => ({ docs: {}, receipts: { web: false, site: LINK.site } }) });
  assert.equal(sync.webBooking(), null);
});

test("a booking from elsewhere is checked field by field", () => {
  assert.deepEqual(cleanBooking(raw()), raw());
  assert.equal(cleanBooking(raw({ kind: "aneh" })).kind, "photo");
  assert.equal(cleanBooking(raw({ people: 1, counted: 2, maxPeople: 0 })).maxPeople, 2);
  assert.equal("phone" in cleanBooking(raw({ phone: "0812" })), false);
  for (const bad of [null, {}, raw({ total: -1 }), raw({ paid: "35000" }), raw({ id: 0 }), raw({ name: " " }), raw({ people: 0 })]) assert.equal(cleanBooking(bad), null);
});

test("a booked session costs the booking plus what was added in the studio", () => {
  const s = session({ peopleCount: 3, makeStory: false, a4Count: 2, miscAddons: [{ productId: "kc", kind: "keychain", name: "Keychain", qty: 2 }] }, raw());
  assert.equal(s.basePrice, 90000); // 70.000 + 1 orang x 20.000, bukan harga kiosk
  const bill = sessionBill(s);
  assert.deepEqual(bill.extras, [{ name: "Tambahan orang di studio", qty: 1, price: 20000 }, { name: "Keychain", qty: 2, price: 15000 }, { name: "Cetak A4", qty: 2, price: 20000 }, { name: "Softcopy tanpa Story", qty: 1, price: 25000 }]);
  assert.deepEqual([bill.total, bill.paid, bill.due], [185000, 35000, 150000]);
  // The web adds the same things up: booking total + extras.
  assert.equal(70000 + bill.extras.reduce((n, i) => n + i.qty * i.price, 0), bill.total);
  assert.equal(session({ peopleCount: 1 }, raw()).totalPrice, 70000); // fewer people: as booked
  assert.equal(session({ peopleCount: 1 }, raw({ counted: 2, people: 1 })).totalPrice, 70000);
});

test("walk-in, add-on only and free events do not use a booking", () => {
  const walkIn = sessionBill(session({ peopleCount: 3 }));
  assert.deepEqual([walkIn.items, walkIn.total, walkIn.paid, walkIn.due], [[{ name: "Photo Box · 3 orang", qty: 1, price: 95000 }], 95000, 0, 95000]);
  assert.equal(priceKioskSession({ peopleCount: 2, addonsOnly: true, miscAddons: [] }, pricing, false, raw()).totalPrice, 0);
  assert.equal(priceKioskSession({ peopleCount: 2, miscAddons: [] }, pricing, true, raw()).totalPrice, 0);
  assert.deepEqual(sessionBill(session({ addonsOnly: true, miscAddons: [{ productId: "kc", kind: "keychain", name: "Keychain", qty: 1 }] })).items, []);
});

test("Pas Foto sheets paid in the booking are not charged again", () => {
  const booking = raw({ kind: "pasfoto", kioskService: "paket-16", people: 1, counted: 1, total: 60000, paid: 60000, sheets: 2, sheetPrice: 10000 });
  const s = session({ serviceId: "paket-16", peopleCount: 1, pasfotoSheets: 3, makeStory: false }, booking);
  assert.deepEqual([s.totalPrice, sessionBill(s).due], [70000, 10000]);
  assert.equal(s.miscAddons[0].qty, 1);
  assert.equal(session({ serviceId: "paket-16", peopleCount: 1, pasfotoSheets: 3 }).totalPrice, 70000); // walk-in: 50.000 + 2 lembar
});

test("staff can pick or remove the booking after the session", () => {
  const body = { serviceId: "photo-box", peopleCount: 3, makeStory: false, a4Count: 1, miscAddons: [{ productId: "kc", kind: "keychain", name: "Keychain", qty: 1 }] };
  const s = session(body);
  const booked = { ...s, ...bookingPatch(s, raw(), pricing) };
  assert.equal(booked.totalPrice, session(body, raw()).totalPrice);
  const back = { ...booked, ...bookingPatch(booked, null, pricing) };
  assert.equal(back.totalPrice, s.totalPrice);
  assert.deepEqual(back.miscAddons, s.miscAddons);
  const pas = session({ serviceId: "paket-16", peopleCount: 1, pasfotoSheets: 3 });
  assert.equal(bookingPatch(pas, raw({ kind: "pasfoto", people: 1, counted: 1, total: 60000, sheets: 3 }), pricing).totalPrice, 60000);
});

test("a payment carries what the web needs, once and for all", () => {
  const s = session({ peopleCount: 2, miscAddons: [{ productId: "kc", kind: "keychain", name: "Keychain", qty: 1 }] }, raw());
  const p = buildPayment(s, { method: "cash", received: 100000, device: "Booth 1", now: new Date("2026-12-28T06:00:00Z") });
  assert.deepEqual([p.status, p.amount, p.received, p.change], ["pending", 50000, 100000, 50000]);
  assert.deepEqual({ ...p.body, token: "" }, { token: "", branch: "tabanan", booking: 7, service: "photo-box", name: "Dewi", people: 2, session: "KIOSK-1", device: "Booth 1",
    items: [{ name: "Keychain", qty: 1, price: 15000 }], total: 85000, payments: { cash: 50000 }, received: 100000, at: "2026-12-28T06:00:00.000Z" });
  assert.equal("body" in publicPayment(p), false);
  const settled = buildPayment(session({}, raw({ paid: 70000 })), {});
  assert.deepEqual([settled.method, settled.body.payments, settled.body.received], [null, {}, null]);
  const walkIn = buildPayment(session({ miscAddons: [{ productId: "kc", kind: "keychain", name: "Keychain", qty: 1 }] }), { method: "qris" });
  assert.deepEqual([walkIn.body.booking, walkIn.body.items.length, walkIn.body.payments, walkIn.body.total], [null, 2, { qris: 95000 }, 95000]);
  const text = receiptMessage({ ...s, payment: p }, "Studio Contoh");
  assert.match(text, /Total: Rp 85\.000/);
  assert.match(text, /Sudah dibayar saat booking: Rp 35\.000/);
  assert.match(text, /Dibayar Cash: Rp 50\.000/);
});

function web(t, answers) {
  const calls = [];
  let sessions = [];
  let link = LINK;
  let now = new Date("2026-12-28T06:00:00Z");
  const booking = createWebBooking({ file: path.join(tmp(t), "web-booking.json"), getLink: () => link, getBranch: () => "tabanan", getSessions: () => sessions,
    updateSession: (id, c) => Object.assign(sessions.find((s) => s.id === id), c), now: () => now, log: { warn() {}, error() {} },
    fetchImpl: async (url, init) => { calls.push({ url, init }); const a = answers.shift(); if (a instanceof Error) throw a; return { status: a.status, json: async () => a.body }; } });
  return { booking, calls, sessions: (v) => { if (v) sessions = v; return sessions; }, link: (v) => { link = v; }, at: (v) => { now = new Date(v); } };
}
const listed = (...rows) => ({ status: 200, body: { success: true, bookings: rows } });

test("today's bookings stay readable without internet and end with the day", async (t) => {
  const w = web(t, [listed(raw(), raw({ id: 8, name: "Rian" }), { rusak: true }), new Error("offline"), listed(raw({ id: 8, name: "Rian", paid: 70000 }))]);
  assert.equal(await w.booking.refresh(), true);
  assert.equal(w.calls[0].url, "https://booking.test/api/kiosk/bookings?branch=tabanan");
  assert.equal(w.calls[0].init.headers["X-Pocip-Kiosk"], KEY);
  assert.deepEqual(w.booking.list().bookings.map((b) => b.id), [7, 8]);
  assert.equal(await w.booking.refresh(), false);
  assert.equal(w.booking.list().bookings.length, 2);
  assert.match(w.booking.list().error, /tidak bisa dihubungi/);
  assert.equal(await w.booking.refresh(), true);
  assert.deepEqual([w.booking.isOpen(7), w.booking.find(7).name, w.booking.find(8).paid, w.booking.list().error], [false, "Dewi Lestari", 70000, null]);
  w.sessions([{ id: "KIOSK-1", booking: raw({ id: 8 }), payment: { status: "pending" } }]);
  assert.deepEqual(w.booking.list().bookings, []); // paid here, the web may not know yet
  w.at("2026-12-29T06:00:00Z");
  assert.equal(w.booking.find(8), null);
  w.link(null);
  assert.equal(await w.booking.refresh(), false);
  assert.equal(w.calls.length, 3);
});

test("Kasir sees per session what is still to be paid", async (t) => {
  let answer = { status: 200, json: async () => ({ bookings: [raw(), raw({ id: 9, paid: 70000 })] }) };
  const web = createWebBooking({ file: path.join(tmp(t), "web.json"), getLink: () => LINK, getBranch: () => "tabanan", getSessions: () => [], updateSession() {}, log: { warn() {} },
    fetchImpl: async () => { if (!answer) throw new Error("offline"); return answer; } });
  const states = (...list) => web.withBills(list).map((s) => s.bill && [s.bill.state, s.bill.due]);
  const booked = session({}, cleanBooking(raw())), prepaid = session({}, cleanBooking(raw({ id: 9, paid: 70000 }))), gone = session({}, cleanBooking(raw({ id: 8 })));
  assert.deepEqual(states(gone), [["open", 35000]]); // today's bookings were never read: nothing says it was settled
  await web.refresh();
  assert.deepEqual(states(session({}), booked, prepaid, gone, { ...booked, payment: { status: "pending" } }, { ...session({}), totalPrice: 0 }, { ...session({}), source: "cashier" }),
    [["open", 80000], ["open", 35000], ["open", 0], ["web", 0], ["paid", 0], ["free", 0], undefined]);
  assert.equal(web.offline(), false);
  answer = null;
  await web.refresh();
  assert.equal(web.offline(), true);
  assert.deepEqual(states(booked, gone), [["open", 35000], ["web", 0]]);
});

test("a payment waits for the internet, then becomes one receipt; a refusal waits for staff", async (t) => {
  const pay = (id) => { const s = { ...session({}, raw({ id })), id: `KIOSK-${id}` }; return { ...s, payment: buildPayment(s, { method: "qris" }) }; };
  const w = web(t, [new Error("offline"), { status: 500, body: null }, { status: 200, body: { success: true, receipt: { number: "INV-1" } } }, { status: 409, body: { success: false, error: "Booking ini sudah punya nota di web." } }, { status: 200, body: { success: true, receipt: { number: "INV-2" } } }]);
  w.sessions([pay(8), pay(7)]); // newest first, as sessions.json
  const token = w.sessions()[1].payment.body.token;
  await w.booking.flush();
  assert.deepEqual(w.sessions().map((s) => s.payment.status), ["pending", "pending"]);
  assert.match(w.sessions()[1].payment.error, /tidak bisa dihubungi/);
  await w.booking.flush();
  assert.match(w.sessions()[1].payment.error, /HTTP 500/);
  assert.equal(w.calls.length, 2); // stops at the first problem
  await w.booking.flush();
  const [refused, sent] = w.sessions().map((s) => s.payment);
  assert.deepEqual([sent.status, sent.number, sent.error], ["sent", "INV-1", undefined]);
  assert.deepEqual([refused.status, refused.error], ["refused", "Booking ini sudah punya nota di web."]);
  assert.deepEqual(w.calls.slice(0, 3).map((c) => JSON.parse(c.init.body).token), [token, token, token]);
  await w.booking.flush();
  assert.equal(w.calls.length, 4);
});

test("a staff PIN opens one session for a few minutes", () => {
  let now = 0;
  const tickets = createPayTickets({ now: () => now, ttl: 1000 });
  const ticket = tickets.issue("KIOSK-1");
  assert.equal(tickets.valid(ticket, "KIOSK-1"), true);
  for (const [t, id] of [[ticket, "KIOSK-2"], ["x", "KIOSK-1"], [undefined, "KIOSK-1"], [["a"], "KIOSK-1"]]) assert.equal(tickets.valid(t, id), false);
  now = 1001;
  assert.equal(tickets.valid(ticket, "KIOSK-1"), false);
});

test("the booking travels with the photos and ends with them", (t) => {
  const dir = tmp(t);
  let gallery = ["a.jpg"];
  const current = createCurrentCustomer({ file: path.join(dir, "c.json"), listPhotos: () => gallery });
  current.set("Dewi", { source: "camera", booking: raw() });
  assert.equal(current.get().booking.id, 7);
  current.set("Rian", { source: "camera" });
  assert.equal("booking" in current.get(), false);
  current.set("Dewi", { booking: raw() });
  gallery = ["b.jpg"];
  assert.equal(current.get().booking, undefined);

  const inbox = createPhotoInbox({ dir: path.join(dir, "inbox") });
  assert.throws(() => inbox.commit(inbox.begin({ count: 1, booking: raw() }).batchId), /Baru 0 dari 1/);
});

test("the customer screen reads a bill, staff routes stay behind the PIN", () => {
  const guard = createAdminSessions().middleware;
  const call = (method, p) => { let passed = false, status = 200; guard({ method, path: p, headers: {} }, { status(s) { status = s; return this; }, json() {} }, () => { passed = true; }); return passed || status; };
  const id = `KIOSK-${"a".repeat(36)}`;
  assert.equal(call("GET", `/session-bill/${id}`), true);
  for (const action of ["open", "booking", "pay", "whatsapp", "receipt"]) assert.equal(call("POST", `/session-bill/${id}/${action}`), true); // server.js asks for the PIN or its ticket
  for (const [m, p] of [["GET", "/web-bookings"], ["POST", `/session-bill/${id}/retry`], ["POST", `/session-bill/${id}/done`], ["GET", "/session-bill/CASH-1"]]) assert.equal(call(m, p), 401);
  assert.ok(staffMayCall("GET /web-bookings") && staffMayCall(`POST /session-bill/${id}/retry`));
});
