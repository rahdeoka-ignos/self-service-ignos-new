// Make the app folder of another platform from the Windows build, so a Mac update can be released
// from Windows without building on a Mac.
//   node scripts/cross-platform-app.mjs [--platform darwin-arm64] [--from <resources/app>] [--out <dir>]
// The app is plain JavaScript except for packages that exist per OS and CPU (sharp's binaries):
// those of the build's own platform are removed and the target's are taken from npm, exactly the
// versions in package-lock.json, checked against its sha512. Then:
//   node scripts/release-payload.mjs --from release/cross/darwin-arm64/app --platform darwin-arm64
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const tar = require("tar");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** "darwin-arm64" → { os: "darwin", cpu: "arm64" }. */
export function parsePlatform(key) {
  const m = /^(darwin|linux|win32)-(arm64|x64)$/.exec(String(key || ""));
  if (!m) throw new Error(`Platform tidak dikenal: ${key} (contoh: darwin-arm64)`);
  return { os: m[1], cpu: m[2] };
}

/** Whether a package (its package.json or lockfile entry) may be installed on `target`. */
export function fitsPlatform(pkg, target) {
  if (Array.isArray(pkg.os) && !pkg.os.includes(target.os)) return false;
  if (Array.isArray(pkg.cpu) && !pkg.cpu.includes(target.cpu)) return false;
  if (Array.isArray(pkg.libc) && target.os !== "linux") return false;
  return true;
}

const isPlatformSpecific = (pkg) => Array.isArray(pkg.os) || Array.isArray(pkg.cpu);

/**
 * Which platform packages to remove from and add to `appDir` for `target`, from the lockfile:
 * remove every installed package made for another OS/CPU; add the target's packages that an
 * installed package lists as optional dependency (sharp → @img/sharp-darwin-arm64 → libvips).
 */
export function planPlatformPackages({ lockPackages, installed, target }) {
  const remove = installed.filter((name) => {
    const entry = lockPackages[`node_modules/${name}`];
    return entry && isPlatformSpecific(entry) && !fitsPlatform(entry, target);
  });
  const present = new Set(installed.filter((n) => !remove.includes(n)));
  const add = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const name of present) {
      const optional = Object.keys(lockPackages[`node_modules/${name}`]?.optionalDependencies || {});
      for (const dep of optional) {
        const entry = lockPackages[`node_modules/${dep}`];
        if (!entry || present.has(dep) || !isPlatformSpecific(entry) || !fitsPlatform(entry, target)) continue;
        add.push({ name: dep, version: entry.version, resolved: entry.resolved, integrity: entry.integrity });
        present.add(dep);
        changed = true;
      }
    }
  }
  return { remove, add };
}

/** Names of the packages in node_modules ("tar", "@img/sharp-win32-x64", …), top level only. */
function installedPackages(nodeModules) {
  const names = [];
  for (const entry of fs.readdirSync(nodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (entry.name.startsWith("@")) {
      for (const sub of fs.readdirSync(path.join(nodeModules, entry.name), { withFileTypes: true })) {
        if (sub.isDirectory()) names.push(`${entry.name}/${sub.name}`);
      }
    } else names.push(entry.name);
  }
  return names;
}

/** sha512 SRI ("sha512-<base64>") of `bytes` equals `integrity`. */
export function matchesIntegrity(bytes, integrity) {
  const [algo, expected] = String(integrity || "").split("-");
  if (algo !== "sha512" || !expected) return false;
  return crypto.createHash("sha512").update(bytes).digest("base64") === expected;
}

async function download(pkg, cacheDir) {
  const file = path.join(cacheDir, `${pkg.name.replace("/", "__")}-${pkg.version}.tgz`);
  if (fs.existsSync(file) && matchesIntegrity(fs.readFileSync(file), pkg.integrity)) return file;
  if (!/^https:\/\/registry\.npmjs\.org\//.test(pkg.resolved || "")) throw new Error(`Alamat paket ${pkg.name} bukan registry npm: ${pkg.resolved}`);
  console.log(`  mengunduh ${pkg.name}@${pkg.version}`);
  const res = await fetch(pkg.resolved);
  if (!res.ok) throw new Error(`${pkg.name}: unduhan gagal (HTTP ${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!matchesIntegrity(bytes, pkg.integrity)) throw new Error(`${pkg.name}: isi unduhan tidak cocok dengan package-lock.json`);
  fs.writeFileSync(file, bytes);
  return file;
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, arg, i, all) => {
    if (arg.startsWith("--")) acc.push([arg.slice(2), all[i + 1]]);
    return acc;
  }, []));
  const platform = args.platform || "darwin-arm64";
  const target = parsePlatform(platform);
  const from = path.resolve(args.from || path.join(root, "release", "win-unpacked", "resources", "app"));
  const out = path.resolve(args.out || path.join(root, "release", "cross", platform, "app"));
  if (!fs.existsSync(path.join(from, "server.js"))) {
    console.error(`Tidak menemukan aplikasi hasil build di ${from}. Jalankan \`npm run dist:dir\` dulu.`);
    process.exit(1);
  }
  const fromPkg = JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));

  console.log(`Menyiapkan aplikasi ${fromPkg.version} untuk ${platform} dari ${from} …`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.cpSync(from, out, { recursive: true });

  const nodeModules = path.join(out, "node_modules");
  const { remove, add } = planPlatformPackages({ lockPackages: lock.packages, installed: installedPackages(nodeModules), target });
  if (!add.length) {
    console.error("Tidak ada paket khusus platform yang perlu ditambahkan; periksa package-lock.json.");
    process.exit(1);
  }
  for (const name of remove) {
    console.log(`  hapus ${name}`);
    fs.rmSync(path.join(nodeModules, name), { recursive: true, force: true });
  }
  // pdf-to-printer's bundled SumatraPDF only runs on Windows (macOS prints through CUPS).
  if (target.os !== "win32") {
    const sumatra = path.join(nodeModules, "pdf-to-printer", "dist");
    for (const f of fs.existsSync(sumatra) ? fs.readdirSync(sumatra) : []) {
      if (/^SumatraPDF/i.test(f)) fs.rmSync(path.join(sumatra, f), { force: true });
    }
  }

  const cacheDir = path.join(root, "release", "cross", "cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  for (const pkg of add) {
    const tgz = await download(pkg, cacheDir);
    const dest = path.join(nodeModules, ...pkg.name.split("/"));
    fs.mkdirSync(dest, { recursive: true });
    await tar.x({ file: tgz, cwd: dest, strip: 1 });
    console.log(`  tambah ${pkg.name}@${pkg.version}`);
  }
  console.log(`Selesai: ${out}`);
  console.log(`Lanjut: node scripts/release-payload.mjs --from "${out}" --platform ${platform}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
