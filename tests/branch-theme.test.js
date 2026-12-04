import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyBranchTheme, splitThemeSave, applyAllPresetRequests, normalizeBranchThemes, groupsOf, THEME_GROUPS } from "../backend/branchTheme.js";
import { THEME_PRESETS } from "../backend/themePresets.js";

const base = () => ({
  ...THEME_PRESETS["clean-minimal"],
  studioName: "IGNOS Studio", logoUrl: "/img/branding/logo.png",
  homeHeadline: "Halo semua", homeSubheadline: "Pilih layanan", freeEventMode: false, enableAddonsStep: true,
});

test("a kiosk shows its branch's own look, texts and flow on top of the base theme", () => {
  const doc = { ...base(), branchThemes: {
    tabanan: { homeHeadline: "Halo Tabanan", homeSubheadline: "", freeEventMode: true, enableAddonsStep: false, enableStoryQuestion: true, enableBonusTutorial: true },
    abiansemal: { presetId: "riso-zine", backgroundColor: "#111111" },
  } };
  const t = applyBranchTheme(doc, "tabanan");
  assert.equal(t.theme.homeHeadline, "Halo Tabanan");
  assert.equal(t.theme.homeSubheadline, "");
  assert.equal(t.theme.freeEventMode, true);
  assert.equal(t.theme.primaryColor, base().primaryColor, "look follows the base");
  assert.equal(t.theme.studioName, "IGNOS Studio", "name and logo are the same everywhere");
  assert.deepEqual(t.groups, ["texts", "flow"]);
  assert.equal("branchThemes" in t.theme, false);

  const a = applyBranchTheme(doc, "abiansemal");
  assert.equal(a.theme.backgroundColor, "#111111");
  assert.equal(a.theme.homeHeadline, "Halo semua");
  assert.deepEqual(a.groups, ["look"]);

  assert.deepEqual(applyBranchTheme(doc, null).groups, []);
  assert.deepEqual(applyBranchTheme(doc, "lain").theme.homeHeadline, "Halo semua");
});

test("odd data from the cloud is cleaned: unknown fields, wrong types, empty branches, PHP's []", () => {
  assert.equal(normalizeBranchThemes([]), undefined);
  assert.equal(normalizeBranchThemes({ x: [] }), undefined);
  assert.deepEqual(normalizeBranchThemes({
    x: { freeEventMode: "ya", studioName: "Lain", homeHeadline: 5, enableAddonsStep: false, logoUrl: "http://x" },
    "../jahat": { homeHeadline: "x" },
  }), { x: { homeHeadline: 5, enableAddonsStep: false } });
  assert.deepEqual(groupsOf({ homeHeadline: "x" }), ["texts"]);
  assert.ok(THEME_GROUPS.look.includes("presetId"));
});

test("saving in the kiosk admin: the branch's own part stays with the branch, the rest goes to the base", () => {
  const doc = { ...base(), branchThemes: { tabanan: { homeHeadline: "Halo Tabanan", homeSubheadline: "Sub" } } };
  const shown = { ...applyBranchTheme(doc, "tabanan").theme, branchTheme: { id: "tabanan" } };
  const saved = splitThemeSave(doc, { ...shown, homeHeadline: "Halo Tabanan baru", primaryColor: "#ff0000" }, "tabanan");
  assert.equal(saved.homeHeadline, "Halo semua", "the base text is untouched");
  assert.equal(saved.branchThemes.tabanan.homeHeadline, "Halo Tabanan baru");
  assert.equal(saved.primaryColor, "#ff0000", "look is not the branch's own: base");
  assert.equal("branchTheme" in saved, false);
  // A computer of another branch (or none) changes the base and keeps every branch's theme.
  const other = splitThemeSave(doc, { homeHeadline: "Baru semua" }, "abiansemal");
  assert.equal(other.homeHeadline, "Baru semua");
  assert.deepEqual(other.branchThemes, doc.branchThemes);
  // Saving never invents a branchThemes field.
  assert.equal("branchThemes" in splitThemeSave(base(), { homeHeadline: "x" }, "tabanan"), false);
});

test("a style picked in the panel for one branch is applied with this kiosk's preset values", () => {
  const doc = { ...base(), branchThemes: { tabanan: { presetRequest: { id: "luxury-wedding", at: 2000 } }, abiansemal: { homeHeadline: "Hai" } } };
  const { theme, resolved } = applyAllPresetRequests(doc);
  assert.equal(resolved, true);
  const own = theme.branchThemes.tabanan;
  assert.equal(own.presetId, "luxury-wedding");
  assert.equal(own.backgroundColor, THEME_PRESETS["luxury-wedding"].backgroundColor);
  assert.equal(own.presetAppliedAt, 2000);
  assert.equal("presetRequest" in own, false);
  assert.equal("homeHeadline" in own, false, "a style never brings texts");
  assert.equal(theme.presetId, base().presetId, "the base look is untouched");
  assert.deepEqual(theme.branchThemes.abiansemal, { homeHeadline: "Hai" });
  // An old copy of the request is dropped, not applied again.
  const again = applyAllPresetRequests({ ...theme, branchThemes: { ...theme.branchThemes, tabanan: { ...own, presetRequest: { id: "riso-zine", at: 1000 } } } });
  assert.equal(again.theme.branchThemes.tabanan.presetId, "luxury-wedding");
  assert.equal(applyAllPresetRequests(base()).resolved, false);
});

test("server: customers get the branch theme, saves split, sync applies branch styles, free event per branch", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /splitThemeSave\(readKioskTheme\(\), req\.body, activeBranch\(\)\?\.id \|\| null\)/);
  assert.match(server, /applyAllPresetRequests\(data\)/);
  assert.match(server, /effectiveKioskTheme\(\)\.theme\.freeEventMode === true/);
  assert.match(server, /if \(req\.query\.base === "1"\) return res\.json\(readKioskTheme\(\)\)/);
});
