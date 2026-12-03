// Pack and sign a kiosk update from an app built by electron-builder (npm run dist:dir).
//   node scripts/release-payload.mjs [--from <resources/app>] [--key <private.pem>] [--out <dir>] [--platform win32-x64]
// Writes <out>/<platform>/latest.json, the full .tar.gz (for shells before 1.0.8), a slim .tar.gz
// without the big asset folders, and assets/<name>-<hash>.tar.gz per asset folder (reused when the
// content did not change). Upload with `npm run publish:update`; kiosks pick them up within hours.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const tar = require("tar");
const { signManifest, checkManifest, checkSlim, platformKey, hashDir, ASSET_DIRS } = require("../electron/updater.cjs");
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

function describe(filePath) {
  const bytes = fs.readFileSync(filePath);
  return { sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

// Slim archive: the same payload minus the asset folders, which travel on their own.
const posix = (p) => p.split(path.sep).join("/").replace(/^\.\//, "");
const isAsset = (p) => ASSET_DIRS.some((dir) => posix(p) === dir || posix(p).startsWith(`${dir}/`));
const slimFile = `pocip-kiosk-${pkg.version}-${platform}-slim.tar.gz`;
await tar.c({ gzip: { level: 9 }, file: path.join(outDir, slimFile), cwd: from, portable: true, filter: (p) => !isAsset(p) }, entries);

// One archive per asset folder, named by its content hash: an unchanged folder keeps its name, so
// it is packed and uploaded once and kiosks that have it skip the download.
const assetsDir = path.join(outDir, "assets");
fs.mkdirSync(assetsDir, { recursive: true });
const assets = [];
for (const dir of ASSET_DIRS) {
  const src = path.join(from, ...dir.split("/"));
  const hash = hashDir(src);
  if (!hash) continue;
  const assetFile = `${path.basename(dir)}-${hash.slice(0, 16)}.tar.gz`;
  const assetPath = path.join(assetsDir, assetFile);
  if (!fs.existsSync(assetPath)) {
    console.log(`Mengemas aset ${dir} …`);
    const tmpPath = `${assetPath}.part`;
    await tar.c({ gzip: { level: 9 }, file: tmpPath, cwd: src, portable: true }, fs.readdirSync(src));
    fs.renameSync(tmpPath, assetPath);
  } else {
    console.log(`Aset ${dir} tidak berubah (${assetFile}).`);
  }
  assets.push({ path: dir, hash, file: assetFile, ...describe(assetPath) });
}

const full = describe(archive);
const manifest = signManifest({
  version: pkg.version,
  platform,
  file,
  sha256: full.sha256,
  size: full.size,
  minShell: Number(pkg.pocip?.minShell ?? 1),
  releasedAt: new Date().toISOString(),
  slim: { file: slimFile, ...describe(path.join(outDir, slimFile)), assets },
}, fs.readFileSync(keyPath, "utf8"));

const problem = checkManifest(manifest, { publicKeyPem: PUBLIC_KEY, platform }) || checkSlim(manifest, { publicKeyPem: PUBLIC_KEY });
if (problem) {
  console.error(`Manifest tidak lolos pemeriksaan aplikasi: ${problem}. Kunci rahasia ini bukan pasangan electron/updateKey.cjs?`);
  process.exit(1);
}
fs.writeFileSync(path.join(outDir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Selesai: ${path.join(outDir, "latest.json")}`);
const mb = (n) => `${Math.max(1, Math.round(n / 1048576))} MB`;
console.log(`         lengkap ${file} (${mb(full.size)}) — untuk aplikasi sebelum 1.0.8`);
console.log(`         ramping ${slimFile} (${mb(manifest.slim.size)}) + aset: ${assets.map((a) => `${a.file} (${mb(a.size)})`).join(", ")}`);
console.log("Unggah dengan: npm run publish:update");
