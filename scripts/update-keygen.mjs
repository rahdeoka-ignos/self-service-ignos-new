// One-time: create the Ed25519 key pair that signs kiosk updates.
//   node scripts/update-keygen.mjs [private-key-path]
// The private key stays with the seller (default ~/.pocip/update-private.pem) and must never be
// committed. The public key is written to electron/updateKey.cjs and ships inside the app.
// Losing the private key means installed kiosks cannot be updated until they are reinstalled.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const privatePath = path.resolve(process.argv[2] || path.join(os.homedir(), ".pocip", "update-private.pem"));

if (fs.existsSync(privatePath)) {
  console.error(`Sudah ada kunci di ${privatePath}. Tidak ditimpa: kiosk yang terpasang hanya menerima update dari kunci itu.`);
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
fs.mkdirSync(path.dirname(privatePath), { recursive: true });
fs.writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });

const publicPem = publicKey.export({ type: "spki", format: "pem" }).trim();
fs.writeFileSync(
  path.join(root, "electron", "updateKey.cjs"),
  `// Public half of the update signing key (scripts/update-keygen.mjs). The app installs only\n`
  + `// update packages signed with the matching private key.\n`
  + `module.exports = { PUBLIC_KEY: ${JSON.stringify(publicPem + "\n")} };\n`,
);

console.log(`Kunci rahasia: ${privatePath}`);
console.log("Simpan cadangannya di tempat aman (misalnya password manager). Jangan masukkan ke git.");
console.log("Kunci publik ditulis ke electron/updateKey.cjs.");
