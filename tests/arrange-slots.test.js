import { test } from "node:test";
import assert from "node:assert/strict";
import { refitSlots, slotCountOf, swapSlots, toArrangeTemplate } from "../src/utils/arrangeSlots.js";

test("slot counts follow the template layout", () => {
  assert.equal(slotCountOf({ layout: "1" }), 1);
  assert.equal(slotCountOf({ layout: "aboutu-v2" }), 2);
  assert.equal(slotCountOf({ layout: "4" }), 4);
  assert.equal(slotCountOf({ layout: "6" }), 6);
  assert.equal(slotCountOf({ layout: "8" }), 8);
  assert.equal(slotCountOf({ layout: "custom", customSlots: [{}, {}, {}] }), 3);
  assert.equal(slotCountOf({ layout: "custom", customSlots: null }), 0);
  assert.equal(slotCountOf(undefined), 0);
});

test("swapping two filled slots trades their photos", () => {
  const slots = { 1: "a.jpg", 2: "b.jpg", 3: "c.jpg" };
  assert.deepEqual(swapSlots(slots, 1, 3), { 1: "c.jpg", 2: "b.jpg", 3: "a.jpg" });
  assert.deepEqual(slots, { 1: "a.jpg", 2: "b.jpg", 3: "c.jpg" }, "the original is left alone");
});

test("swapping onto an empty slot moves the photo there", () => {
  assert.deepEqual(swapSlots({ 1: "a.jpg", 2: "b.jpg" }, 1, 4), { 2: "b.jpg", 4: "a.jpg" });
  assert.deepEqual(swapSlots({ 2: "b.jpg" }, 1, 2), { 1: "b.jpg" });
  assert.deepEqual(swapSlots(undefined, 1, 2), {});
});

test("swapping a slot with itself changes nothing", () => {
  assert.deepEqual(swapSlots({ 1: "a.jpg" }, 1, 1), { 1: "a.jpg" });
});

test("swapping carries zoom/position along with the photo", () => {
  const t = { 1: { scale: 2, x: 10, y: 0 } };
  assert.deepEqual(swapSlots(t, 1, 3), { 3: { scale: 2, x: 10, y: 0 } });
});

test("a new template keeps the photos in order and fills from slot 1", () => {
  const { slots, dropped } = refitSlots({ 1: "a.jpg", 3: "c.jpg", 4: "d.jpg" }, 6);
  assert.deepEqual(slots, { 1: "a.jpg", 2: "c.jpg", 3: "d.jpg" });
  assert.deepEqual(dropped, []);
});

test("photos that no longer fit a smaller template are dropped, the first ones kept", () => {
  const { slots, dropped } = refitSlots({ 1: "a.jpg", 2: "b.jpg", 3: "c.jpg", 4: "d.jpg" }, 2);
  assert.deepEqual(slots, { 1: "a.jpg", 2: "b.jpg" });
  assert.deepEqual(dropped, ["c.jpg", "d.jpg"]);
});

test("slot numbers sort as numbers, not text", () => {
  const { slots } = refitSlots({ 10: "j.jpg", 2: "b.jpg", 1: "a.jpg" }, 8);
  assert.deepEqual(slots, { 1: "a.jpg", 2: "b.jpg", 3: "j.jpg" });
  assert.deepEqual(refitSlots(undefined, 4), { slots: {}, dropped: [] });
});

test("a template from the catalogue gets the shape the print uses", () => {
  const entry = { id: 7, name: "Summer Vibes", overlay: "", layout: "custom", slots: [{ x: 0 }], preview: "", previewTemplate: "" };
  assert.deepEqual(toArrangeTemplate(entry), {
    background: "/templates/Summer Vibes/background.png",
    overlay: undefined,
    layout: "custom",
    customSlots: [{ x: 0 }],
  });
});
