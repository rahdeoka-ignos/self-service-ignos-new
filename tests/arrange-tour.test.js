import fs from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ARRANGE_TOUR_STEPS, VISIBLE_TOUR_STEPS, galleryLocked, tourStepFor, tourText } from "../src/app/components/arrange-tour/arrangeTourSteps.js";

const ids = ARRANGE_TOUR_STEPS.map((s) => s.id);
const at = (id) => ids.indexOf(id);
const state = (over = {}) => ({ filledCount: 0, slotCount: 4, adjusted: false, previewed: false, printPreviewed: false, ...over });
const labels = (over = {}) => ({ previewButton: "Lihat Preview Cetak", nextButton: "Lanjut ke Cetak 2", morePrints: true, ...over });

test("the Susun Foto tour is short and points at elements of the page", () => {
  assert.deepEqual(ids, ["pick", "preview", "adjust", "fill", "check", "next"]);
  for (const step of ARRANGE_TOUR_STEPS) {
    assert.match(step.target, /^arrange-/);
    assert.ok(step.until || step.button, `${step.id} needs a way to move on`);
    if (step.hidden) continue;
    for (const l of [labels(), labels({ nextButton: "Lanjutkan", morePrints: false })]) {
      const title = tourText(step.title, l);
      assert.ok(title.length > 0 && title.length <= 40, title);
      assert.ok(tourText(step.body, l).length > 0, step.id);
    }
  }
  // Filling the slots is left to the customer: no card while they pick.
  assert.equal(ARRANGE_TOUR_STEPS[at("fill")].hidden, true);
  assert.equal(VISIBLE_TOUR_STEPS.length, ARRANGE_TOUR_STEPS.length - 1);
});

test("the last steps name the buttons on screen", () => {
  const next = ARRANGE_TOUR_STEPS[at("next")];
  assert.match(tourText(ARRANGE_TOUR_STEPS[at("check")].body, labels()), /“Lihat Preview Cetak”/);
  assert.match(tourText(next.body, labels()), /“Lanjut ke Cetak 2”.*cetakan berikutnya/);
  assert.match(tourText(next.body, labels({ nextButton: "Lanjutkan", morePrints: false })), /“Lanjutkan”/);
});

test("the tour waits for the customer to do each step", () => {
  assert.equal(tourStepFor(0, state()), at("pick"));
  assert.equal(tourStepFor(0, state({ filledCount: 1 })), at("preview"));
  // The HD preview step waits for Preview (or its "Lanjut" button).
  assert.equal(tourStepFor(at("preview"), state({ filledCount: 2 })), at("preview"));
  assert.equal(tourStepFor(at("preview"), state({ filledCount: 1, previewed: true })), at("adjust"));
  assert.equal(tourStepFor(at("adjust"), state({ filledCount: 1, adjusted: true })), at("fill"));
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 3, adjusted: true })), at("fill"));
  // All slots filled: the tour comes back at "check" and waits for the print Preview.
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 4, adjusted: true })), at("check"));
  assert.equal(tourStepFor(at("check"), state({ filledCount: 4, adjusted: true, printPreviewed: true })), at("next"));
  // "next" only closes with its button (or the next/Lanjutkan button on the page).
  assert.equal(tourStepFor(at("next"), state({ filledCount: 4, adjusted: true, printPreviewed: true })), at("next"));
});

test("steps already done are passed, and never moved back", () => {
  // Previewed a photo before picking one: the HD step is not shown again.
  assert.equal(tourStepFor(0, state({ filledCount: 1, previewed: true })), at("adjust"));
  // One-slot template: after zooming, the slot is already full, so straight to "check".
  assert.equal(tourStepFor(at("adjust"), state({ filledCount: 1, slotCount: 1, adjusted: true })), at("check"));
  // "Sudah pas" without zooming, slots still empty: on to "fill".
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 1 })), at("fill"));
  // Removing a photo later does not reopen an earlier step.
  assert.equal(tourStepFor(at("next"), state()), at("next"));
  assert.equal(tourStepFor(ARRANGE_TOUR_STEPS.length, state()), ARRANGE_TOUR_STEPS.length);
});

test("the gallery stays still while the customer is asked to tap a photo", () => {
  assert.deepEqual(ARRANGE_TOUR_STEPS.filter((s) => s.lockScroll).map((s) => s.id), ["pick"]);
  assert.equal(galleryLocked(at("pick"), false), true);
  // The intro pop-up also keeps it still.
  assert.equal(galleryLocked(at("pick"), true), true);
  for (const id of ["preview", "adjust", "fill", "check", "next"]) assert.equal(galleryLocked(at(id), false), false, id);
  // Tour over: free to scroll.
  assert.equal(galleryLocked(ARRANGE_TOUR_STEPS.length, false), false);
});

test("the photos placed during the tour stay in their slots when it ends", () => {
  const next = ARRANGE_TOUR_STEPS[at("next")];
  assert.doesNotMatch(tourText(next.body, labels()), /latihan|dikosongkan/);
  const page = fs.readFileSync(new URL("../src/app/screens/PhotoArrangement.tsx", import.meta.url), "utf8");
  assert.equal(page.includes("setFilledSlots({})"), false);
});
