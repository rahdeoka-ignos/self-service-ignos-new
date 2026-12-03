// Updates the kiosk without an app-store signature: only the "payload" (server.js, backend/, the
// built UI in dist/, node_modules) is replaced. The installed Electron shell (this folder) stays.
//
// Release server (static files, e.g. on Hostinger):
//   <base>/<platform>-<arch>/latest.json   manifest, signed with the seller's Ed25519 key
//   <base>/<platform>-<arch>/<file>.tar.gz payload archive named in the manifest
//   <base>/<platform>-<arch>/<slim>.tar.gz  the same payload without the big asset folders (shell 2+)
//   <base>/<platform>-<arch>/assets/<name>-<hash>.tar.gz  one asset folder (dist/templates, …)
// A shell that knows "slim" downloads the small archive and only the asset folders whose content
// hash it does not already have in the running or bundled payload; older shells take the full one.
// Installed payloads live in <userData>/versions/<version>/; the app runs the newest one that is
// ready, not marked bad, and made for this shell. The payload shipped inside the installer is the
// fallback.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
// tar is loaded only when an update is installed, so a missing package never stops the app.
const loadTar = () => require("tar");

/** Bump when the shell ↔ payload contract changes; payloads declare the shell they need. */
const SHELL_API = 1;

const READY = ".ready";
const BAD = ".bad";
const BAD_LIST = "bad-versions.json";
const VERSION_RE = /^\d+\.\d+\.\d+$/;

function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function platformKey(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}

/** Big folders that change rarely and travel apart from the code (see the header). */
const ASSET_DIRS = ["dist/templates", "dist/addons"];
const ASSET_PATH_RE = /^dist\/[a-z0-9-]+$/;
const FILE_RE = /^[\w.-]+\.tar\.gz$/;

/**
 * Content hash of a folder: every file's path (with /) and sha256, in sorted order. The same on
 * Windows and macOS and after a tar round trip, so a kiosk can tell it already has an asset.
 * @returns {string|null} null when the folder does not exist
 */
function hashDir(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
  const files = [];
  (function walk(rel) {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) files.push(child);
    }
  })("");
  files.sort();
  const total = crypto.createHash("sha256");
  for (const rel of files) {
    const digest = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, ...rel.split("/")))).digest("hex");
    total.update(`${rel}\0${digest}\n`);
  }
  return total.digest("hex");
}

/** The text that is signed: every field that decides what gets installed. */
function signedText(m) {
  return ["pocip-update-v1", m.version, m.platform, m.sha256, String(m.size), String(m.minShell)].join("\n");
}

/** Signed text of the slim part: its archive and every asset, tied to the release. */
function slimSignedText(m) {
  const slim = m.slim || {};
  const assets = (Array.isArray(slim.assets) ? slim.assets : []).map((a) => [a.path, a.hash, a.file, a.sha256, String(a.size)].join(" "));
  return ["pocip-update-slim-v1", m.version, m.platform, String(m.minShell), slim.file, slim.sha256, String(slim.size), ...assets].join("\n");
}

function signManifest(manifest, privateKeyPem) {
  const out = { ...manifest, signature: crypto.sign(null, Buffer.from(signedText(manifest)), privateKeyPem).toString("base64") };
  if (manifest.slim) {
    out.slim = { ...manifest.slim, signature: crypto.sign(null, Buffer.from(slimSignedText(manifest)), privateKeyPem).toString("base64") };
  }
  return out;
}

const isSha = (v) => /^[a-f0-9]{64}$/.test(String(v));
const isSize = (v) => Number.isInteger(v) && v > 0;

/** @returns {string|null} why the slim part must not be used (the full archive still can be) */
function checkSlim(m, { publicKeyPem }) {
  const slim = m.slim;
  if (!slim || typeof slim !== "object") return "tidak ada paket ramping";
  if (!FILE_RE.test(String(slim.file)) || !isSha(slim.sha256) || !isSize(slim.size)) return "paket ramping tidak valid";
  if (!Array.isArray(slim.assets)) return "daftar aset tidak valid";
  const seen = new Set();
  for (const a of slim.assets) {
    if (!a || !ASSET_PATH_RE.test(String(a.path)) || seen.has(a.path)) return "jalur aset tidak valid";
    if (!isSha(a.hash) || !FILE_RE.test(String(a.file)) || !isSha(a.sha256) || !isSize(a.size)) return `aset ${a.path} tidak valid`;
    seen.add(a.path);
  }
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(slimSignedText(m)), publicKeyPem, Buffer.from(String(slim.signature || ""), "base64"));
  } catch {}
  return ok ? null : "tanda tangan paket ramping tidak cocok";
}

/** @returns {string|null} why the manifest must not be used, or null when it is fine */
function checkManifest(m, { publicKeyPem, platform, shellApi = SHELL_API }) {
  if (!m || typeof m !== "object") return "manifest kosong";
  if (!VERSION_RE.test(String(m.version))) return "versi tidak valid";
  if (m.platform !== platform) return `manifest untuk ${m.platform}, bukan ${platform}`;
  if (!/^[a-f0-9]{64}$/.test(String(m.sha256))) return "sha256 tidak valid";
  if (!Number.isInteger(m.size) || m.size <= 0) return "ukuran tidak valid";
  if (!Number.isInteger(m.minShell) || m.minShell > shellApi) return `butuh aplikasi versi baru (shell ${m.minShell}), pasang ulang installer`;
  if (typeof m.file !== "string" || !/^[\w.-]+\.tar\.gz$/.test(m.file)) return "nama file tidak valid";
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(signedText(m)), publicKeyPem, Buffer.from(String(m.signature || ""), "base64"));
  } catch {}
  return ok ? null : "tanda tangan tidak cocok";
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** Version and shell requirement of a payload folder, or null when it is not a usable payload. */
function payloadInfo(dir) {
  const pkg = readJson(path.join(dir, "package.json"));
  if (!pkg || !VERSION_RE.test(String(pkg.version)) || !fs.existsSync(path.join(dir, "server.js"))) return null;
  return { dir, version: pkg.version, minShell: Number(pkg.pocip?.minShell ?? 1) };
}

/**
 * Payload folders to try, best first: installed updates newer than the bundled payload (ready,
 * not bad, made for this shell), then the bundled payload.
 */
function payloadCandidates({ bundledDir, versionsDir, shellApi = SHELL_API }) {
  const bundled = payloadInfo(bundledDir);
  if (!bundled) throw new Error(`Isi aplikasi tidak lengkap: ${bundledDir}`);
  let installed = [];
  if (fs.existsSync(versionsDir)) {
    const bad = badVersions(versionsDir);
    installed = fs.readdirSync(versionsDir)
      .filter((name) => VERSION_RE.test(name) && !bad.includes(name))
      .map((name) => path.join(versionsDir, name))
      .filter((dir) => fs.existsSync(path.join(dir, READY)) && !fs.existsSync(path.join(dir, BAD)))
      .map(payloadInfo)
      .filter((p) => p && p.minShell <= shellApi && compareVersions(p.version, bundled.version) > 0)
      .sort((a, b) => compareVersions(b.version, a.version));
  }
  return [...installed, { ...bundled, bundled: true }];
}

/**
 * Versions that failed on this computer. Kept in a list beside the version folders, because a
 * bad folder is deleted by cleanup and the same version would otherwise be downloaded and tried
 * again every night. Only a newer release replaces it.
 */
function badVersions(versionsDir) {
  const list = readJson(path.join(versionsDir, BAD_LIST));
  return Array.isArray(list) ? list.map((e) => e.version) : [];
}

function markBad(dir, reason) {
  const versionsDir = path.dirname(dir);
  const version = path.basename(dir);
  try { fs.writeFileSync(path.join(dir, BAD), JSON.stringify({ at: new Date().toISOString(), reason })); } catch {}
  if (!VERSION_RE.test(version)) return;
  try {
    const list = (readJson(path.join(versionsDir, BAD_LIST)) || []).filter((e) => e.version !== version);
    list.push({ version, at: new Date().toISOString(), reason });
    fs.writeFileSync(path.join(versionsDir, BAD_LIST), JSON.stringify(list.slice(-20), null, 2));
  } catch {}
}

/** Keep the running payload and anything newer; remove older or bad installed versions. */
function cleanupVersions(versionsDir, runningVersion) {
  if (!fs.existsSync(versionsDir)) return [];
  const removed = [];
  for (const name of fs.readdirSync(versionsDir)) {
    const dir = path.join(versionsDir, name);
    const stale = !VERSION_RE.test(name)
      ? name.startsWith(".tmp-")
      : fs.existsSync(path.join(dir, BAD)) || !fs.existsSync(path.join(dir, READY)) || compareVersions(name, runningVersion) < 0;
    if (stale) {
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}

/**
 * GET with node:http(s), following redirects. Not fetch(): in Electron's main process a large
 * fetch body piped through Readable.fromWeb stalled before the end.
 * @returns {Promise<import("node:http").IncomingMessage>}
 */
function get(url, { timeoutMs, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https:") ? https : http;
    const req = client.get(url, { headers: { "Cache-Control": "no-cache", "User-Agent": "PocipKiosk-Updater" } }, (res) => {
      const location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location) {
        res.resume();
        if (redirects <= 0) return reject(new Error("terlalu banyak redirect"));
        return resolve(get(new URL(location, url).href, { timeoutMs, redirects: redirects - 1 }));
      }
      resolve(res);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("waktu habis")));
    req.on("error", reject);
  });
}

async function fetchManifest(url, { timeoutMs = 15_000 } = {}) {
  const res = await get(url, { timeoutMs });
  if (res.statusCode === 404) { res.resume(); return null; } // nothing published for this platform yet
  if (res.statusCode !== 200) { res.resume(); throw new Error(`manifest HTTP ${res.statusCode}`); }
  let body = "";
  res.setEncoding("utf8");
  for await (const chunk of res) {
    body += chunk;
    if (body.length > 64 * 1024) throw new Error("manifest terlalu besar");
  }
  return JSON.parse(body);
}

async function download(url, file, { expectedSize, timeoutMs = 60_000 }) {
  // timeoutMs is per socket inactivity, so a slow but steady connection still finishes.
  const res = await get(url, { timeoutMs });
  if (res.statusCode !== 200) { res.resume(); throw new Error(`unduhan HTTP ${res.statusCode}`); }
  const hash = crypto.createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform(chunk, enc, done) {
      size += chunk.length;
      if (size > expectedSize) return done(new Error("ukuran unduhan melebihi manifest"));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(res, meter, fs.createWriteStream(file));
  return { sha256: hash.digest("hex"), size };
}

/**
 * Check the release server and install a newer payload if there is one. Never touches the running
 * payload; the new one is used after the next server restart.
 * @returns {Promise<{status: "none"|"current"|"installed"|"skipped", version?: string, reason?: string}>}
 */
async function checkForUpdate({ baseUrl, versionsDir, currentVersion, publicKeyPem, platform = platformKey(), shellApi = SHELL_API, reuseDirs = [], log = () => {} }) {
  const folder = `${baseUrl.replace(/\/+$/, "")}/${platform}`;
  const manifest = await fetchManifest(`${folder}/latest.json`);
  if (!manifest) return { status: "none" };
  const problem = checkManifest(manifest, { publicKeyPem, platform, shellApi });
  if (problem) {
    log(`update ditolak: ${problem}`);
    return { status: "skipped", version: manifest.version, reason: problem };
  }
  if (compareVersions(manifest.version, currentVersion) <= 0) return { status: "current", version: currentVersion };

  const target = path.join(versionsDir, manifest.version);
  if (fs.existsSync(path.join(target, READY))) return { status: "installed", version: manifest.version };
  if (badVersions(versionsDir).includes(manifest.version)) return { status: "skipped", version: manifest.version, reason: "versi ini pernah gagal dijalankan di komputer ini" };

  fs.mkdirSync(versionsDir, { recursive: true });
  const tmp = path.join(versionsDir, `.tmp-${manifest.version}-${process.pid}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const out = path.join(tmp, "payload");
    fs.mkdirSync(out);
    const slimProblem = checkSlim(manifest, { publicKeyPem });
    if (slimProblem) {
      if (manifest.slim) log(`paket ramping dilewati: ${slimProblem}`);
      await fetchArchive({ url: `${folder}/${manifest.file}`, part: manifest, tmp, out, label: `update ${manifest.version}`, log });
    } else {
      await fetchArchive({ url: `${folder}/${manifest.slim.file}`, part: manifest.slim, tmp, out, label: `update ${manifest.version} (ramping)`, log });
      for (const asset of manifest.slim.assets) {
        await installAsset({ asset, folder, tmp, out, reuseDirs, log });
      }
    }
    const info = payloadInfo(out);
    if (!info || info.version !== manifest.version) throw new Error("isi paket tidak sesuai versi manifest");
    fs.writeFileSync(path.join(out, READY), JSON.stringify({ at: new Date().toISOString(), sha256: manifest.sha256 }));
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(out, target);
    log(`update ${manifest.version} siap dipakai`);
    return { status: "installed", version: manifest.version };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Download one archive, check it against the manifest, and unpack it into `out`. */
async function fetchArchive({ url, part, tmp, out, label, log }) {
  log(`mengunduh ${label} (${Math.max(1, Math.round(part.size / 1048576))} MB)`);
  const archive = path.join(tmp, path.basename(url));
  const got = await download(url, archive, { expectedSize: part.size });
  if (got.size !== part.size || got.sha256 !== part.sha256) throw new Error("isi unduhan tidak cocok dengan manifest");
  fs.mkdirSync(out, { recursive: true });
  await loadTar().x({ file: archive, cwd: out, strict: true });
  fs.rmSync(archive, { force: true });
}

/**
 * Put one asset folder into the new payload: copied from a payload already on this computer when
 * its content hash matches, otherwise downloaded. Either way the result is checked by hash.
 */
async function installAsset({ asset, folder, tmp, out, reuseDirs, log }) {
  const dest = path.join(out, ...asset.path.split("/"));
  fs.rmSync(dest, { recursive: true, force: true });
  for (const dir of reuseDirs) {
    const src = dir && path.join(dir, ...asset.path.split("/"));
    let same = false;
    try { same = hashDir(src) === asset.hash; } catch {}
    if (!same) continue;
    fs.cpSync(src, dest, { recursive: true });
    if (hashDir(dest) === asset.hash) {
      log(`aset ${asset.path} sudah ada, tidak diunduh`);
      return;
    }
    fs.rmSync(dest, { recursive: true, force: true });
  }
  await fetchArchive({ url: `${folder}/assets/${asset.file}`, part: asset, tmp, out: dest, label: `aset ${asset.path}`, log });
  if (hashDir(dest) !== asset.hash) throw new Error(`isi aset ${asset.path} tidak cocok dengan manifest`);
}

module.exports = {
  SHELL_API,
  ASSET_DIRS,
  hashDir,
  checkSlim,
  compareVersions,
  platformKey,
  signedText,
  signManifest,
  checkManifest,
  payloadInfo,
  payloadCandidates,
  markBad,
  badVersions,
  cleanupVersions,
  checkForUpdate,
};
