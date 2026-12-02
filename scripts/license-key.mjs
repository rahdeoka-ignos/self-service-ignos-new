// Pocip license signing key (ECDSA P-256). Licenses are normally issued from the notification
// server's superadmin panel; this script is for the one-time setup and as an offline backup.
//
//   node scripts/license-key.mjs keygen [private-key-path]
//       Creates the key pair (default ~/.pocip/license-private.pem, never overwritten) and writes
//       the public half to backend/licensePublicKey.js. A NEW key makes every existing license
//       invalid, so only do this once (or on purpose, after a leak).
//
//   node scripts/license-key.mjs env [private-key-path]
//       Prints the line for ignos-notify's .env: POCIP_LICENSE_PRIVATE_KEY=<base64 of the PEM>.
//
//   node scripts/license-key.mjs make "<Studio name>" <days|lifetime> [plan] [private-key-path]
//       Signs a POCIP-V2 key without the server (e.g. when the server is down).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultKey = path.join(os.homedir(), ".pocip", "license-private.pem");
const [cmd, ...args] = process.argv.slice(2);
const LIFETIME_EXP = Date.parse("9999-01-01T00:00:00+08:00");

function readPrivate(p = defaultKey) {
  if (!fs.existsSync(p)) {
    console.error(`Kunci rahasia tidak ada di ${p}. Jalankan dulu: node scripts/license-key.mjs keygen`);
    process.exit(1);
  }
  return crypto.createPrivateKey(fs.readFileSync(p, "utf8"));
}

if (cmd === "keygen") {
  const privatePath = path.resolve(args[0] || defaultKey);
  if (fs.existsSync(privatePath)) {
    console.error(`Sudah ada kunci di ${privatePath}. Tidak ditimpa: semua lisensi yang sudah terbit memakai kunci itu.`);
    process.exit(1);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  fs.mkdirSync(path.dirname(privatePath), { recursive: true });
  fs.writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  const file = path.join(root, "backend", "licensePublicKey.js");
  const src = fs.readFileSync(file, "utf8").replace(/`-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----\n`/, `\`${publicKey.export({ type: "spki", format: "pem" })}\``);
  fs.writeFileSync(file, src);
  console.log(`Kunci rahasia: ${privatePath}`);
  console.log("Simpan cadangannya di tempat aman (password manager). Jangan masukkan ke git.");
  console.log("Kunci publik ditulis ke backend/licensePublicKey.js.");
} else if (cmd === "env") {
  const pem = readPrivate(args[0] ? path.resolve(args[0]) : undefined).export({ type: "pkcs8", format: "pem" });
  console.log(`POCIP_LICENSE_PRIVATE_KEY=${Buffer.from(pem).toString("base64")}`);
} else if (cmd === "make") {
  const [client, duration, plan, keyPath] = args;
  const lifetime = duration === "lifetime";
  const days = Number(duration);
  if (!client || (!lifetime && !(days > 0))) {
    console.error('Pakai: node scripts/license-key.mjs make "Nama Studio" <hari|lifetime> [paket]');
    process.exit(1);
  }
  const now = Date.now();
  const payload = lifetime
    ? { client, plan: plan || "Lifetime (Selamanya)", created: now, exp: LIFETIME_EXP, lifetime: true }
    : { client, plan: plan || `Paket ${days} Hari`, created: now, exp: now + days * 86_400_000, days };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.sign("sha256", Buffer.from(`POCIP-V2.${b64}`), readPrivate(keyPath ? path.resolve(keyPath) : undefined));
  console.log(`POCIP-V2.${b64}.${sig.toString("base64url")}`);
} else {
  console.error("Perintah: keygen | env | make. Lihat keterangan di atas file ini.");
  process.exit(1);
}
