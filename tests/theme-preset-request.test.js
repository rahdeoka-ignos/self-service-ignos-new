import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyPresetRequest, presetCatalog, LOOK_FIELDS } from "../backend/themePresetRequest.js";
import { THEME_PRESETS, PRESET_INFO } from "../backend/themePresets.js";
import { createConfigSync, compareVersions, RESOLVED } from "../backend/configSync.js";

const studioTheme = () => ({
  ...THEME_PRESETS["riso-zine"],
  studioName: "IGNOS STUDIO", logoUrl: "/img/branding/logo-1.png",
  homeHeadline: "Halo dari owner", homeSubheadline: "Sub owner",
  freeEventMode: false, enableAddonsStep: false, enableStoryQuestion: true, enableBonusTutorial: true,
});

test("a preset request changes the look only: name, logo, texts and flow switches stay", () => {
  const { theme, resolved } = applyPresetRequest({ ...studioTheme(), presetRequest: { id: "luxury-wedding", at: 1000 } });
  assert.equal(resolved, true);
  assert.equal("presetRequest" in theme, false);
  for (const f of LOOK_FIELDS) assert.deepEqual(theme[f], THEME_PRESETS["luxury-wedding"][f], f);
  // Romantic Champagne turns free event mode on in the kiosk admin; from the panel it must not.
  assert.equal(THEME_PRESETS["luxury-wedding"].freeEventMode, true);
  assert.deepEqual(
    [theme.freeEventMode, theme.enableAddonsStep, theme.studioName, theme.logoUrl, theme.homeHeadline, theme.presetAppliedAt],
    [false, false, "IGNOS STUDIO", "/img/branding/logo-1.png", "Halo dari owner", 1000],
  );
});

test("old, unknown or custom requests are dropped without changing the look", () => {
  const applied = { ...studioTheme(), presetAppliedAt: 2000 };
  for (const presetRequest of [{ id: "dark-studio", at: 1500 }, { id: "nope", at: 3000 }, { id: "custom", at: 3000 }, null, { id: "dark-studio" }]) {
    const { theme, resolved } = applyPresetRequest({ ...applied, presetRequest });
    assert.equal(resolved, true);
    assert.deepEqual(theme, applied);
  }
  assert.deepEqual(applyPresetRequest(applied), { theme: applied, resolved: false });
});

test("the catalog lists every preset card with colours, without the preset values", () => {
  const items = presetCatalog();
  assert.deepEqual(items.map((i) => i.id), PRESET_INFO.map((i) => i.id));
  assert.equal(items.some((i) => i.id === "custom"), false);
  const riso = items.find((i) => i.id === "riso-zine");
  assert.deepEqual(riso.colors, ["#f3eedf", "#294c9b", "#df644f", "#243449"]);
  assert.equal("borderColor" in riso, false);
});

test("compareVersions", () => {
  assert.equal(compareVersions("1.0.10", "1.0.9"), 1);
  assert.equal(compareVersions("1.0.9", "1.0.9"), 0);
  assert.equal(compareVersions(null, "1.0.0"), -1);
  assert.equal(compareVersions("1.1.0", undefined), 1);
});

function fakeServer() {
  const srv = { docs: {}, puts: [], catalog: null };
  srv.api = {
    get: async () => ({ docs: structuredClone(srv.docs), assets: [], presetCatalog: srv.catalog && { hash: srv.catalog.hash, appVersion: srv.catalog.appVersion } }),
    put: async (key, { data, baseVersion, booth }) => {
      srv.puts.push(key);
      const cur = srv.docs[key];
      if ((cur?.version || 0) !== baseVersion) return { status: 409, doc: cur };
      srv.docs[key] = { version: baseVersion + 1, data, updatedAt: new Date().toISOString(), updatedBy: booth };
      return { status: 200, version: baseVersion + 1 };
    },
    putCatalog: async (body) => { srv.puts.push("catalog"); srv.catalog = body; return { status: 200 }; },
    putAsset: async () => ({ status: 200 }),
    getAsset: async () => Buffer.alloc(0),
  };
  return srv;
}

function kiosk(appVersion = "1.0.9") {
  const file = { theme: studioTheme() };
  const docs = { kiosk_theme: {
    read: () => structuredClone(file.theme),
    write: (d) => { const r = applyPresetRequest(d); file.theme = structuredClone(r.theme); return r.resolved ? RESOLVED : undefined; },
    mtime: () => 0,
  } };
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "preset-")), "state.json");
  const sync = createConfigSync({ stateFile, docs, assets: { has: () => true, read: () => Buffer.alloc(0), write() {} },
    catalog: () => ({ appVersion, items: presetCatalog() }), booth: () => `Booth ${appVersion}`, log: { log() {} } });
  return { file, sync };
}

test("a style picked in the panel is applied by the kiosk and sent back without the request", async () => {
  const srv = fakeServer();
  const a = kiosk();
  const b = kiosk();
  await a.sync.syncOnce(srv.api);
  await b.sync.syncOnce(srv.api);
  assert.equal(srv.docs.kiosk_theme.version, 1);
  assert.equal(srv.catalog.items.length, PRESET_INFO.length);

  // The owner panel saves a request on top of version 1.
  srv.docs.kiosk_theme = { ...srv.docs.kiosk_theme, version: 2, data: { ...srv.docs.kiosk_theme.data, presetRequest: { id: "dark-studio", at: Date.now() } } };
  await a.sync.syncOnce(srv.api);
  assert.equal(a.file.theme.primaryColor, THEME_PRESETS["dark-studio"].primaryColor);
  assert.equal(a.file.theme.freeEventMode, false);
  assert.equal(srv.docs.kiosk_theme.version, 3);
  assert.equal("presetRequest" in srv.docs.kiosk_theme.data, false); // the panel stops showing "menunggu kiosk"

  await b.sync.syncOnce(srv.api);
  assert.equal(b.file.theme.presetId, "dark-studio");
  const puts = srv.puts.length;
  await a.sync.syncOnce(srv.api);
  await b.sync.syncOnce(srv.api);
  assert.equal(srv.puts.length, puts); // settled: nothing more to send
});

test("an older kiosk never replaces the catalog of a newer one", async () => {
  const srv = fakeServer();
  await kiosk("1.0.10").sync.syncOnce(srv.api);
  srv.catalog.items = srv.catalog.items.slice(0, 2); // pretend 1.0.10 knows other presets
  srv.catalog.hash = "newer";
  const old = kiosk("1.0.9");
  await old.sync.syncOnce(srv.api);
  assert.equal(srv.catalog.appVersion, "1.0.10");
  assert.equal(srv.puts.filter((p) => p === "catalog").length, 1);
});
