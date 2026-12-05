import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { parsePlatform, fitsPlatform, planPlatformPackages, matchesIntegrity } from "../scripts/cross-platform-app.mjs";

const mac = parsePlatform("darwin-arm64");

test("parsePlatform reads os and cpu, rejects unknown keys", () => {
  assert.deepEqual(mac, { os: "darwin", cpu: "arm64" });
  assert.deepEqual(parsePlatform("win32-x64"), { os: "win32", cpu: "x64" });
  assert.throws(() => parsePlatform("mac"), /tidak dikenal/);
});

test("fitsPlatform follows the os/cpu/libc fields", () => {
  assert.equal(fitsPlatform({}, mac), true);
  assert.equal(fitsPlatform({ os: ["darwin"], cpu: ["arm64"] }, mac), true);
  assert.equal(fitsPlatform({ os: ["darwin"], cpu: ["x64"] }, mac), false);
  assert.equal(fitsPlatform({ os: ["win32"], cpu: ["x64"] }, mac), false);
  assert.equal(fitsPlatform({ os: ["linux"], cpu: ["arm64"], libc: ["musl"] }, { os: "darwin", cpu: "arm64" }), false);
});

// The relevant slice of package-lock.json (sharp 0.34.5).
const lockPackages = {
  "node_modules/sharp": { version: "0.34.5", optionalDependencies: {
    "@img/sharp-darwin-arm64": "0.34.5", "@img/sharp-darwin-x64": "0.34.5", "@img/sharp-win32-x64": "0.34.5", "@img/sharp-linuxmusl-arm64": "0.34.5",
  } },
  "node_modules/@img/sharp-darwin-arm64": { version: "0.34.5", resolved: "https://registry.npmjs.org/@img/sharp-darwin-arm64/-/sharp-darwin-arm64-0.34.5.tgz",
    integrity: "sha512-a", os: ["darwin"], cpu: ["arm64"], optional: true, optionalDependencies: { "@img/sharp-libvips-darwin-arm64": "1.2.4" } },
  "node_modules/@img/sharp-libvips-darwin-arm64": { version: "1.2.4", resolved: "https://registry.npmjs.org/@img/sharp-libvips-darwin-arm64/-/sharp-libvips-darwin-arm64-1.2.4.tgz",
    integrity: "sha512-b", os: ["darwin"], cpu: ["arm64"], optional: true },
  "node_modules/@img/sharp-darwin-x64": { version: "0.34.5", os: ["darwin"], cpu: ["x64"], optional: true },
  "node_modules/@img/sharp-linuxmusl-arm64": { version: "0.34.5", os: ["linux"], cpu: ["arm64"], libc: ["musl"], optional: true },
  "node_modules/@img/sharp-win32-x64": { version: "0.34.5", os: ["win32"], cpu: ["x64"], optional: true },
  "node_modules/tar": { version: "7.4.3" },
};

test("planPlatformPackages swaps the Windows sharp binaries for the Mac ones", () => {
  const plan = planPlatformPackages({ lockPackages, installed: ["sharp", "tar", "@img/sharp-win32-x64", "@img/colour"], target: mac });
  assert.deepEqual(plan.remove, ["@img/sharp-win32-x64"]);
  assert.deepEqual(plan.add.map((p) => `${p.name}@${p.version}`), ["@img/sharp-darwin-arm64@0.34.5", "@img/sharp-libvips-darwin-arm64@1.2.4"]);
  assert.equal(plan.add[0].integrity, "sha512-a");
});

test("planPlatformPackages adds nothing that is already there", () => {
  const plan = planPlatformPackages({ lockPackages, installed: ["sharp", "@img/sharp-darwin-arm64", "@img/sharp-libvips-darwin-arm64"], target: mac });
  assert.deepEqual(plan, { remove: [], add: [] });
});

test("matchesIntegrity checks the sha512 SRI of package-lock.json", () => {
  const bytes = Buffer.from("isi paket");
  const sri = `sha512-${crypto.createHash("sha512").update(bytes).digest("base64")}`;
  assert.equal(matchesIntegrity(bytes, sri), true);
  assert.equal(matchesIntegrity(Buffer.from("lain"), sri), false);
  assert.equal(matchesIntegrity(bytes, "sha1-abc"), false);
  assert.equal(matchesIntegrity(bytes, undefined), false);
});
