import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readOnboarding, updateOnboarding, onboardingSteps, onboardingStatus } from "../backend/onboarding.js";
import { TOUR_STEPS } from "../src/app/components/admin-tour/tourSteps.js";

const fresh = { licenseValid: false, defaultPin: true, brandingSaved: false, pricingSaved: false, printerReady: false, driveConnected: false, themeChosen: false };

test("a fresh install has seven open steps in setup order", () => {
  const steps = onboardingSteps(fresh);
  assert.deepEqual(steps.map((s) => s.id), ["license", "pin", "branding", "pricing", "printer", "drive", "theme"]);
  assert.ok(steps.every((s) => !s.done));
  assert.equal(steps.find((s) => s.id === "pin").action, "change-pin");
  assert.ok(steps.filter((s) => s.id !== "pin").every((s) => s.path.startsWith("/admin")));
});

test("steps are ticked from the configuration, and the checklist reports progress", () => {
  const status = onboardingStatus({}, { ...fresh, licenseValid: true, defaultPin: false, printerReady: true });
  assert.deepEqual(status.steps.filter((s) => s.done).map((s) => s.id), ["license", "pin", "printer"]);
  assert.deepEqual([status.doneCount, status.total, status.allDone, status.tourDone, status.checklistDismissed], [3, 7, false, false, false]);
  const done = onboardingStatus({ tourDoneAt: "x" }, { licenseValid: true, defaultPin: false, brandingSaved: true, pricingSaved: true, printerReady: true, driveConnected: true, themeChosen: true });
  assert.equal(done.allDone, true);
  assert.equal(done.tourDone, true);
});

test("tour and checklist state is stored once per installation and can be reset", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-onboarding-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "data", "onboarding.json");
  assert.deepEqual(readOnboarding(file), {});

  updateOnboarding(file, { tourDoneAt: true }, new Date("2026-11-30T10:00:00Z"));
  updateOnboarding(file, { themeSavedAt: true, ignored: "text" }, new Date("2026-11-30T11:00:00Z"));
  assert.deepEqual(readOnboarding(file), { tourDoneAt: "2026-11-30T10:00:00.000Z", themeSavedAt: "2026-11-30T11:00:00.000Z" });

  updateOnboarding(file, { tourDoneAt: false });
  assert.deepEqual(Object.keys(readOnboarding(file)), ["themeSavedAt"]);

  fs.writeFileSync(file, "{broken");
  assert.deepEqual(readOnboarding(file), {}); // a damaged file never blocks the admin
});

test("the menu tour covers every sidebar menu, in sidebar order, and ends at the Tutorial button", () => {
  const layout = fs.readFileSync(new URL("../src/app/components/AdminLayout.tsx", import.meta.url), "utf8");
  const sidebar = [...layout.matchAll(/path: "(\/admin[^"]*)"/g)].map((m) => m[1]);
  const menuSteps = TOUR_STEPS.map((s) => s.target).filter((t) => typeof t === "string" && t.startsWith("/admin"));
  assert.deepEqual(menuSteps, sidebar);
  assert.equal(new Set(menuSteps).size, menuSteps.length);
  assert.equal(TOUR_STEPS[0].target, null);
  assert.equal(TOUR_STEPS.at(-1).target, "tutorial-button");
  assert.match(layout, /data-tour="tutorial-button"/);
  assert.match(layout, /data-tour=\{path\}/);
  for (const step of TOUR_STEPS) assert.ok(step.title && step.body.length > 20, step.title);
});
