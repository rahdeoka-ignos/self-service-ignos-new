import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { seedDataRoot, SEED_STUDIO_NAME } from "../backend/paths.js";

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `pocip-${name}-`));
}

test("a new data folder gets the default templates and theme, never overwriting the studio's own", (t) => {
  const appDir = tempDir("app");
  const dataRoot = tempDir("data");
  t.after(() => { fs.rmSync(appDir, { recursive: true, force: true }); fs.rmSync(dataRoot, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(appDir, "public/templates/classic"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "public/templates/templates.json"), "[]");
  fs.writeFileSync(path.join(appDir, "public/templates/classic/background.png"), "png");
  fs.writeFileSync(path.join(appDir, "public/kiosk-theme.json"), '{"from":"app"}');
  fs.mkdirSync(path.join(dataRoot, "public"), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, "public/kiosk-theme.json"), '{"from":"studio"}');

  const copied = seedDataRoot({ appDir, dataRoot });

  assert.deepEqual(copied, ["public/templates"]);
  assert.ok(fs.existsSync(path.join(dataRoot, "public/templates/classic/background.png")));
  assert.equal(fs.readFileSync(path.join(dataRoot, "public/kiosk-theme.json"), "utf8"), '{"from":"studio"}');
  assert.ok(fs.statSync(path.join(dataRoot, "data")).isDirectory());
  assert.deepEqual(seedDataRoot({ appDir, dataRoot }), []); // second start: nothing to do
});

test("a new studio's theme does not carry the developer studio's name or logo", (t) => {
  const appDir = tempDir("app");
  const dataRoot = tempDir("data");
  t.after(() => { fs.rmSync(appDir, { recursive: true, force: true }); fs.rmSync(dataRoot, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(appDir, "public"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "public/kiosk-theme.json"), JSON.stringify({ presetId: "riso-zine", studioName: "IGNOS STUDIO", logoUrl: "/img/branding/logo.png" }));

  assert.ok(seedDataRoot({ appDir, dataRoot }).includes("public/kiosk-theme.json"));
  const theme = JSON.parse(fs.readFileSync(path.join(dataRoot, "public/kiosk-theme.json"), "utf8"));
  assert.deepEqual(theme, { presetId: "riso-zine", studioName: SEED_STUDIO_NAME, logoUrl: "" });
  assert.match(fs.readFileSync(path.join(appDir, "public/kiosk-theme.json"), "utf8"), /IGNOS STUDIO/); // the app's own file is untouched
});

test("a new studio starts without the developer studio's printer profile", (t) => {
  const appDir = tempDir("app");
  const dataRoot = tempDir("data");
  t.after(() => { fs.rmSync(appDir, { recursive: true, force: true }); fs.rmSync(dataRoot, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(appDir, "dist"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "dist/printers.json"), JSON.stringify({ version: 1, profiles: [{ id: "4r-mantap", label: "IGNOS ABIANSEMAL" }] }));

  seedDataRoot({ appDir, dataRoot });
  assert.equal(fs.existsSync(path.join(dataRoot, "public/printers.json")), false);
});

test("running from the app folder itself (git checkout) copies nothing", () => {
  const dir = tempDir("same");
  try {
    fs.mkdirSync(path.join(dir, "public/templates"), { recursive: true });
    assert.deepEqual(seedDataRoot({ appDir: dir, dataRoot: dir }), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
