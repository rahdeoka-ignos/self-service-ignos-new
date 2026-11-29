// Pack and sign a kiosk update from an app built by electron-builder (npm run dist:dir).
//   node scripts/release-payload.mjs [--from <resources/app>] [--key <private.pem>] [--out <dir>] [--platform win32-x64]
// Writes <out>/<platform>/latest.json and the .tar.gz it names. Upload both files to the update
// folder on the hosting (same <platform> subfolder); kiosks pick them up within a few hours.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const tar = require("tar");
const { signManifest, checkManifest, platformKey } = require("../electron/updater.cjs");
const { PUBLIC_KEY } = require("../electron/updateKey.cjs");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, arg, i, all) => {
  if (arg.startsWith("--")) acc.push([arg.slice(2), all[i + 1]]);
  return acc;
}, []));

function defaultAppDir() {
  const candidates = [
    "release/win-unpacked/resources/app",
    "release/mac-arm64/Pocip Kiosk.app/Contents/Resources/app",
    "release/mac/Pocip Kiosk.app/Contents/Resources/app",
  ].map((p) => path.join(root, p));
  return candidates.find((p) => fs.existsSync(path.join(p, "package.json")));
}

const from = path.resolve(args.from || defaultAppDir() || "");
if (!fs.existsSync(path.join(from, "server.js"))) {
  console.error("Tidak menemukan aplikasi hasil build. Jalankan `npm run dist:dir` dulu, atau beri --from <folder resources/app>.");
  process.exit(1);
}
const keyPath = path.resolve(args.key || path.join(os.homedir(), ".pocip", "update-private.pem"));
if (!fs.existsSync(keyPath)) {
  console.error(`Kunci rahasia tidak ada: ${keyPath}`);
  process.exit(1);
}
const platform = args.platform || platformKey();
const pkg = JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8"));
const outDir = path.resolve(args.out || path.join(root, "release", "updates"), platform);
fs.mkdirSync(outDir, { recursive: true });

// Everything but the shell (electron/), which stays as installed on each kiosk.
const entries = fs.readdirSync(from).filter((name) => name !== "electron");
const file = `pocip-kiosk-${pkg.version}-${platform}.tar.gz`;
const archive = path.join(outDir, file);
console.log(`Mengemas ${pkg.version} untuk ${platform} dari ${from} …`);
await tar.c({ gzip: { level: 9 }, file: archive, cwd: from, portable: true }, entries);

const bytes = fs.readFileSync(archive);
const manifest = signManifest({
  version: pkg.version,
  platform,
  file,
  sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  minShell: Number(pkg.pocip?.minShell ?? 1),
  releasedAt: new Date().toISOString(),
}, fs.readFileSync(keyPath, "utf8"));

const problem = checkManifest(manifest, { publicKeyPem: PUBLIC_KEY, platform });
if (problem) {
  console.error(`Manifest tidak lolos pemeriksaan aplikasi: ${problem}. Kunci rahasia ini bukan pasangan electron/updateKey.cjs?`);
  process.exit(1);
}
fs.writeFileSync(path.join(outDir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Selesai: ${path.join(outDir, "latest.json")}`);
console.log(`         ${archive} (${Math.round(bytes.length / 1048576)} MB)`);
console.log(`Unggah kedua file ke folder update/${platform}/ di hosting.`);
