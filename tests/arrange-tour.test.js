import { test } from "node:test";
import assert from "node:assert/strict";
import { ARRANGE_TOUR_STEPS, tourStepFor } from "../src/app/components/arrange-tour/arrangeTourSteps.js";

const ids = ARRANGE_TOUR_STEPS.map((s) => s.id);
const at = (id) => ids.indexOf(id);
const state = (over = {}) => ({ filledCount: 0, slotCount: 4, adjusted: false, previewed: false, ...over });

test("the Susun Foto tour is short and points at elements of the page", () => {
  assert.deepEqual(ids, ["pick", "preview", "adjust", "fill", "finish"]);
  for (const step of ARRANGE_TOUR_STEPS) {
    assert.match(step.target, /^arrange-/);
    assert.ok(step.title.length <= 40, step.title);
    assert.ok(step.until || step.button, `${step.id} needs a way to move on`);
  }
});

test("the tour waits for the customer to do each step", () => {
  assert.equal(tourStepFor(0, state()), at("pick"));
  assert.equal(tourStepFor(0, state({ filledCount: 1 })), at("preview"));
  // The HD preview step waits for Preview (or its "Lanjut" button).
  assert.equal(tourStepFor(at("preview"), state({ filledCount: 2 })), at("preview"));
  assert.equal(tourStepFor(at("preview"), state({ filledCount: 1, previewed: true })), at("adjust"));
  assert.equal(tourStepFor(at("adjust"), state({ filledCount: 1, adjusted: true })), at("fill"));
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 3, adjusted: true })), at("fill"));
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 4, adjusted: true })), at("finish"));
  // "finish" only closes with its button (or Preview / Lanjutkan on the page).
  assert.equal(tourStepFor(at("finish"), state({ filledCount: 4, adjusted: true })), at("finish"));
});

test("steps already done are passed, and never moved back", () => {
  // Previewed a photo before picking one: the HD step is not shown again.
  assert.equal(tourStepFor(0, state({ filledCount: 1, previewed: true })), at("adjust"));
  // One-slot template: after zooming, the slot is already full, so straight to "finish".
  assert.equal(tourStepFor(at("adjust"), state({ filledCount: 1, slotCount: 1, adjusted: true })), at("finish"));
  // "Sudah pas" without zooming, slots still empty: on to "fill".
  assert.equal(tourStepFor(at("fill"), state({ filledCount: 1 })), at("fill"));
  // Removing a photo later does not reopen an earlier step.
  assert.equal(tourStepFor(at("finish"), state()), at("finish"));
  assert.equal(tourStepFor(ARRANGE_TOUR_STEPS.length, state()), ARRANGE_TOUR_STEPS.length);
});
