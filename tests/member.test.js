import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanBooking, cleanMember, memberLine, sessionBill, buildPayment, receiptMessage, createWebBooking } from "../backend/webBooking.js";

const card = (with_ = {}) => ({ success: true, state: "member", member: { code: "ABCD2345", name: "Dewi", visit: 2, steps: 6, url: "https://booking.test/m/ABCD2345", bonus: { step: 2, label: "2 cetak 4R", discount: 20000, value: 20000 }, next: { visit: 3, label: "Gantungan kunci" }, ...with_ } });
const raw = (with_ = {}) => ({ id: 7, time: "10.00", name: "Dewi", service: "Photobox", product: "Lift", room: "Bilik 1", kioskService: "photo-box", kind: "photo", people: 2, counted: 2, maxPeople: 6,
  personPrice: 20000, total: 70000, paid: 35000, items: [{ name: "Lift", qty: 1, price: 70000 }], sheets: 0, sheetPrice: 0, notes: [], webOnly: false, ...with_ });
const session = (with_ = {}) => ({ id: "KIOSK-1", source: "kiosk", timestamp: "2027-01-02T03:00:00.000Z", branchId: "tabanan", customerName: "Dewi", customerPhone: "6281234567890", serviceId: "photo-box", serviceName: "Photo Box", peopleCount: 2,
  basePrice: 80000, totalPrice: 100000, print4rCount: 2, miscAddons: [{ kind: "misc", name: "Cetak 4R", qty: 2, price: 10000 }], ...with_ });
const web = (t, answers) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-member-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asked = [];
  return { asked, booking: createWebBooking({ file: path.join(dir, "w.json"), getLink: () => ({ site: "https://booking.test", key: `pkk_${"a".repeat(40)}` }), getBranch: () => "tabanan", getSessions: () => [], updateSession() {}, log: { warn() {}, error() {} },
    fetchImpl: async (url, init) => { asked.push({ path: new URL(url).pathname, body: JSON.parse(init.body) }); const a = answers.shift(); if (a instanceof Error) throw a; return { status: a.status ?? 200, json: async () => a.body ?? a }; } }) };
};

test("only a complete answer of the web becomes a card", () => {
  assert.deepEqual(cleanMember(card()), { state: "member", code: "ABCD2345", name: "Dewi", visit: 2, steps: 6, url: "https://booking.test/m/ABCD2345", bonus: { label: "2 cetak 4R", discount: 20000, booked: false }, next: { visit: 3, label: "Gantungan kunci" } });
  assert.deepEqual(cleanMember({ state: "ask", maybe: { code: "ABCD2345", name: "Dewi" } }), { state: "ask", maybe: { code: "ABCD2345", name: "Dewi" } });
  assert.deepEqual(cleanMember({ state: "off", member: null }), { state: "off" });
  for (const bad of [null, {}, card({ url: "javascript:alert(1)" }), card({ code: "x" }), { state: "ask" }, { state: "aneh" }]) assert.equal(cleanMember(bad), null);
});

test("a bonus lowers the bill and the web gets it apart from the items", () => {
  const s = session({ member: cleanMember(card()) });
  const before = sessionBill(session()), bill = sessionBill(s);
  assert.deepEqual([bill.total, bill.due], [before.total - 20000, before.due - 20000]);
  assert.deepEqual(bill.extras.at(-1), { name: "Bonus member: 2 cetak 4R", qty: 1, price: -20000, bonus: true });
  assert.equal([...bill.items, ...bill.extras].reduce((n, i) => n + i.qty * i.price, 0), bill.total);
  const { body } = buildPayment(s, { method: "cash" });
  assert.deepEqual([body.member, body.discount, body.phone, body.total], ["ABCD2345", 20000, "6281234567890", bill.total]);
  assert.ok(body.items.every((i) => i.price >= 0));
  assert.equal(body.items.reduce((n, i) => n + i.qty * i.price, 0) - body.discount, body.total);
  assert.match(receiptMessage({ ...s, payment: buildPayment(s, { method: "cash" }) }, "Studio"), /Bonus member: 2 cetak 4R.*-Rp 20\.000/);
});

test("a bonus never gives money back, and a note costs nothing", () => {
  const free = sessionBill(session({ member: cleanMember(card({ bonus: { label: "Sesi gratis", discount: 999999 } })) }));
  assert.deepEqual([free.total, free.due], [0, 0]);
  const booked = sessionBill(session({ basePrice: 70000, totalPrice: 70000, miscAddons: [], print4rCount: 0, booking: cleanBooking(raw({ paid: 70000 })), member: cleanMember(card()) }));
  assert.deepEqual([booked.total, booked.paid, booked.due], [70000, 70000, 0]);
  const note = sessionBill(session({ member: cleanMember(card({ bonus: { label: "Tambah 10 menit", discount: 0 } })) }));
  assert.equal(note.total, sessionBill(session()).total);
  assert.equal(Object.is(note.extras.at(-1).price, -0), false);
});

test("a free session of the booking itself keeps its minus", () => {
  const booking = cleanBooking(raw({ total: 0, paid: 0, items: [{ name: "Lift", qty: 1, price: 70000 }, { name: "Bonus member: Sesi gratis", qty: 1, price: -70000 }] }));
  const s = session({ basePrice: 0, totalPrice: 0, miscAddons: [], print4rCount: 0, booking, member: cleanMember(card({ bonus: { label: "Sesi gratis", discount: 0, booked: true } })) });
  const bill = sessionBill(s);
  assert.deepEqual([bill.items.map((i) => i.price), bill.extras, bill.due], [[70000, -70000], [], 0]);
  assert.equal(buildPayment(s, {}).body.discount, 0);
});

test("the web is asked with this bill, and staff can say who it is", async (t) => {
  const w = web(t, [card(), card(), { success: true, state: "none" }, { status: 422, body: { success: false, error: "Kode member tidak ditemukan." } }, { status: 404, body: null }, new Error("offline")]);
  assert.equal((await w.booking.askMember(session(), "tabanan")).code, "ABCD2345");
  assert.equal(w.asked[0].path, "/api/kiosk/member");
  const { items, ...asked } = w.asked[0].body;
  assert.deepEqual(asked, { branch: "tabanan", booking: null, name: "Dewi", phone: "6281234567890", service: "photo-box", people: 2 });
  assert.deepEqual(items, [{ name: "Photo Box · 2 orang", qty: 1, price: 80000 }, { name: "Cetak 4R", qty: 2, price: 10000 }]);
  await w.booking.askMember(session({ member: cleanMember(card()), customerName: "Customer" }), "tabanan");
  assert.deepEqual([w.asked[1].body.code, w.asked[1].body.name, w.asked[1].body.items], ["ABCD2345", null, items]); // the bonus itself is not asked about
  assert.deepEqual(await w.booking.askMember(session({ member: { state: "ask" } }), "tabanan", { new: true }), { state: "none" });
  assert.equal(w.asked[2].body.new, true);
  await assert.rejects(w.booking.askMember(session(), "tabanan", { code: "ZZZZ2222" }), /tidak ditemukan/);
  assert.equal(await w.booking.askMember(session(), "tabanan"), null); // a web without the member program
  assert.equal(await w.booking.askMember(session(), "tabanan"), null);
  assert.deepEqual(await w.booking.askMember(session({ addonsOnly: true }), "tabanan"), { state: "none" });
  assert.equal(w.asked.length, 6);
});

test("the card link goes under the softcopy message", () => {
  assert.equal(memberLine(cleanMember(card())), "\n\nKartu member Kakak, kunjungan ke-3 dapat Gantungan kunci:\nhttps://booking.test/m/ABCD2345");
  assert.equal(memberLine({ state: "ask" }), "");
  assert.equal(memberLine(undefined), "");
});
