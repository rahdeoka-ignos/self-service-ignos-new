import test from "node:test";
import assert from "node:assert/strict";
import { applyBranchPrices, keepBookingPrices } from "../backend/pricing.js";

const stored = {
  session: { basePrice: 100000 },
  keychains: [{ id: "k", price: 12000 }],
  branchPrices: { tabanan: { session: { basePrice: 80000 }, prints: { printA4Price: 25000 }, items: { keychains: { k: 15000 } } } },
  bookingPrices: { tabanan: { session: { basePrice: 80000 }, items: { keychains: { k: 15000 } } } },
};

test("an admin save cannot change or remove the booking web's prices", () => {
  const sent = { ...stored, bookingPrices: undefined, branchPrices: { tabanan: { session: { basePrice: 1 }, prints: { printA4Price: 30000 } }, abiansemal: { session: { basePrice: 90000 } } } };
  const out = keepBookingPrices(sent, stored);
  assert.deepEqual(out.branchPrices, {
    tabanan: { session: { basePrice: 80000 }, prints: { printA4Price: 30000 }, items: { keychains: { k: 15000 } } },
    abiansemal: { session: { basePrice: 90000 } },
  });
  assert.deepEqual(out.bookingPrices, stored.bookingPrices);
  assert.deepEqual(sent.branchPrices.tabanan.session, { basePrice: 1 }); // input untouched
});

test("a reset keeps the booking web's prices and nothing else", () => {
  const out = keepBookingPrices({ session: { basePrice: 50000 } }, stored);
  assert.deepEqual(out, { session: { basePrice: 50000 }, branchPrices: stored.bookingPrices, bookingPrices: stored.bookingPrices });
});

test("kiosk-only studios are not affected, and a client cannot lock prices itself", () => {
  const doc = { session: { basePrice: 1 }, branchPrices: { a: { session: { basePrice: 2 } } } };
  assert.deepEqual(keepBookingPrices(doc, doc), doc);
  assert.deepEqual(keepBookingPrices({ ...doc, bookingPrices: { a: { session: { basePrice: 9 } } } }, doc), doc);
});

test("customers get the price without the bookkeeping", () => {
  const out = applyBranchPrices(stored, "tabanan");
  assert.equal(out.session.basePrice, 80000);
  assert.equal(out.keychains[0].price, 15000);
  assert.ok(!("bookingPrices" in out) && !("branchPrices" in out));
});
