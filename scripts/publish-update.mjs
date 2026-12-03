// Upload a packed kiosk update (scripts/release-payload.mjs) to the update folder on the hosting.
//   node scripts/publish-update.mjs [--platform win32-x64] [--dir release/updates] [--dry-run]
//
// Only the /updates folder is touched: the site that serves it (pocip.ignosstudio.com) is a
// client's photobooth project and must stay as it is. The archive goes up first and the manifest
// last, each under a temporary name that is renamed when complete, so a kiosk never sees a
// manifest whose archive is missing or half uploaded. Older archives are removed except the one
// before this release.
//
// Needs the SSH key unlocked in ssh-agent (ssh-add ~/.ssh/ignos_deploy). Override the target with
// POCIP_UPDATE_SSH ("user@host"), POCIP_UPDATE_SSH_PORT, POCIP_UPDATE_SSH_KEY, POCIP_UPDATE_REMOTE_DIR
// and POCIP_UPDATE_PUBLIC_URL.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { checkManifest, platformKey } = require("../electron/updater.cjs");
const { PUBLIC_KEY } = require("../electron/updateKey.cjs");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const dryRun = argv.includes("--dry-run");

const SSH_TARGET = process.env.POCIP_UPDATE_SSH || "u820358067@46.202.138.211";
const SSH_PORT = process.env.POCIP_UPDATE_SSH_PORT || "65002";
const SSH_KEY = process.env.POCIP_UPDATE_SSH_KEY || path.join(os.homedir(), ".ssh", "ignos_deploy");
const REMOTE_DIR = process.env.POCIP_UPDATE_REMOTE_DIR || "domains/pocip.ignosstudio.com/public_html/updates";
const PUBLIC_URL = (process.env.POCIP_UPDATE_PUBLIC_URL || "https://pocip.ignosstudio.com/updates").replace(/\/+$/, "");

const platform = arg("platform") || platformKey();
const localDir = path.resolve(arg("dir") || path.join(root, "release", "updates"), platform);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

// --- what is going up ---------------------------------------------------------------------
const manifestFile = path.join(localDir, "latest.json");
if (!fs.existsSync(manifestFile)) fail(`Tidak ada ${manifestFile}. Jalankan dulu: npm run dist:dir lalu npm run release:update`);
const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
const problem = checkManifest(manifest, { publicKeyPem: PUBLIC_KEY, platform });
if (problem) fail(`Manifest ditolak (${problem}); kiosk juga akan menolaknya. Tidak ada yang diunggah.`);
const archive = path.join(localDir, manifest.file);
if (!fs.existsSync(archive) || fs.statSync(archive).size !== manifest.size) fail(`Arsip ${archive} tidak ada atau ukurannya beda dengan manifest.`);

// Only names the updater itself accepts reach the remote shell.
if (!/^[\w.-]+\.tar\.gz$/.test(manifest.file) || !/^[\w-]+$/.test(platform)) fail("Nama file atau platform tidak valid.");
if (!/^[\w./-]+$/.test(REMOTE_DIR) || REMOTE_DIR.includes("..")) fail("POCIP_UPDATE_REMOTE_DIR tidak valid.");
const remote = `${REMOTE_DIR}/${platform}`;

// --- upload -------------------------------------------------------------------------------
const sshBase = ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes"];
function run(cmd, args, { input } = {}) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  if (dryRun) return "";
  const result = spawnSync(cmd, args, { stdio: [input === undefined ? "inherit" : "pipe", "pipe", "inherit"], input, encoding: "utf8" });
  if (result.error) fail(`${cmd} tidak bisa dijalankan: ${result.error.message}`);
  if (result.status !== 0) fail(`${cmd} gagal (kode ${result.status}). Kunci SSH sudah dibuka? ssh-add ${SSH_KEY}`);
  return result.stdout;
}
// On Windows use the system OpenSSH: it talks to the Windows ssh-agent where the key is unlocked
// (Git Bash's own ssh, earlier on PATH in a Git Bash shell, does not).
const winSsh = (name) => {
  const file = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", `${name}.exe`);
  return process.platform === "win32" && fs.existsSync(file) ? file : name;
};
const ssh = (script) => run(winSsh("ssh"), [...sshBase, "-p", SSH_PORT, SSH_TARGET, script]);
const scp = (from, to) => run(winSsh("scp"), [...sshBase, "-P", SSH_PORT, "-q", from, `${SSH_TARGET}:${to}`]);

// Rules for the updates folder only (the site's own .htaccess stays untouched): no listing, and
// no caching of the manifest by the browser or Hostinger's CDN, so kiosks see a release at once.
const UPDATES_HTACCESS = `# Pocip Kiosk updates (written by scripts/publish-update.mjs)
Options -Indexes
<IfModule mod_mime.c>
    AddType application/json .json
    AddType application/gzip .gz
</IfModule>
<Files "latest.json">
    <IfModule mod_expires.c>
        ExpiresActive Off
    </IfModule>
    <IfModule mod_headers.c>
        Header set Cache-Control "no-store, no-cache, must-revalidate, max-age=0"
    </IfModule>
</Files>
<FilesMatch "\\.part$">
    Require all denied
</FilesMatch>
`;

console.log(`Mengunggah ${manifest.version} (${platform}, ${Math.round(manifest.size / 1048576)} MB) ke ${PUBLIC_URL}/${platform}/`);
ssh(`mkdir -p '${remote}'`);
run(winSsh("ssh"), [...sshBase, "-p", SSH_PORT, SSH_TARGET, `cat > '${REMOTE_DIR}/.htaccess.part' && mv -f '${REMOTE_DIR}/.htaccess.part' '${REMOTE_DIR}/.htaccess'`], { input: UPDATES_HTACCESS });
scp(archive, `${remote}/${manifest.file}.part`);
ssh(`cd '${remote}' && mv -f '${manifest.file}.part' '${manifest.file}'`);
scp(manifestFile, `${remote}/latest.json.part`);
// Keep this archive and the newest older one; everything else in the platform folder goes.
ssh(`cd '${remote}' && mv -f latest.json.part latest.json && ls -t *.tar.gz 2>/dev/null | grep -vx '${manifest.file}' | tail -n +2 | xargs -r rm -f -- && ls -la`);

// --- check what kiosks will see -----------------------------------------------------------
if (!dryRun) {
  const url = `${PUBLIC_URL}/${platform}/latest.json?t=${Date.now()}`;
  const res = await fetch(url, { headers: { "Cache-Control": "no-cache" } });
  const served = res.ok ? await res.json().catch(() => null) : null;
  if (!served || served.version !== manifest.version || served.sha256 !== manifest.sha256) {
    fail(`Terunggah, tetapi ${url} belum menyajikan manifest ini (HTTP ${res.status}). Cek cache/CDN hosting.`);
  }
  const head = await fetch(`${PUBLIC_URL}/${platform}/${manifest.file}`, { method: "HEAD" });
  const size = Number(head.headers.get("content-length"));
  if (!head.ok || (size && size !== manifest.size)) fail(`Arsip belum bisa diunduh dengan benar (HTTP ${head.status}, ${size} byte).`);
  console.log(`Selesai. Kiosk ${platform} mengambil ${manifest.version} pada cek berikutnya (atau Admin → Lisensi → Cek sekarang).`);
}
