// Kiosk license: POCIP-V2.<base64url JSON payload>.<base64url ECDSA P-256 / SHA-256 signature>.
// The signature covers "POCIP-V2.<payload part>". Kiosks verify offline with the PUBLIC key
// (backend/licensePublicKey.js), so nothing on a kiosk can issue a license: only the
// notification server holds the private key. POCIP-V1 (shared HMAC secret) is no longer accepted.
import crypto from "crypto";

export const LICENSE_PREFIX = "POCIP-V2";

export function verifyLicenseKey(keyStr, publicKey) {
  if (!keyStr || typeof keyStr !== "string") {
    return { valid: false, error: "Kode lisensi kosong." };
  }
  const parts = keyStr.trim().split(".");
  if (parts[0] === "POCIP-V1") {
    return { valid: false, error: "Kode lisensi format lama (POCIP-V1) sudah tidak berlaku. Minta kode baru POCIP-V2 ke admin Pocip." };
  }
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) {
    return { valid: false, error: "Format kode lisensi tidak valid (Wajib format POCIP-V2)." };
  }
  const [, b64Payload, signature] = parts;
  let signed = false;
  try {
    signed = crypto.verify("sha256", Buffer.from(`${LICENSE_PREFIX}.${b64Payload}`), publicKey, Buffer.from(signature, "base64url"));
  } catch {
    signed = false;
  }
  if (!signed) {
    return { valid: false, error: "Tanda tangan digital tidak cocok atau lisensi telah dimanipulasi." };
  }
  try {
    const payload = JSON.parse(Buffer.from(b64Payload, "base64url").toString("utf-8"));
    if (!payload.client || !payload.exp) {
      return { valid: false, error: "Struktur isi lisensi tidak lengkap." };
    }
    return { valid: true, payload };
  } catch (err) {
    return { valid: false, error: "Gagal membaca payload lisensi: " + err.message };
  }
}

/** Expiry (ms) of the installed license, or null when there is none or it is not valid. */
export function installedLicenseExp(record, publicKey) {
  if (!record?.licenseKey) return null;
  const v = verifyLicenseKey(record.licenseKey, publicKey);
  return v.valid ? Number(v.payload.exp) : null;
}

/**
 * A key offered by the notification server or the print hub (automatic renewal).
 * Returns the license record to install, or null when the key is invalid, already
 * expired, or does not end later than the installed one. Never throws.
 */
export function chooseNewerLicense({ current, offeredKey, publicKey, now = Date.now(), source = "server" }) {
  const offered = verifyLicenseKey(offeredKey, publicKey);
  if (!offered.valid) return null;
  const exp = Number(offered.payload.exp);
  if (!Number.isFinite(exp) || exp <= now) return null;
  const currentExp = installedLicenseExp(current, publicKey);
  if (currentExp !== null && exp <= currentExp) return null;
  return {
    licenseKey: offeredKey.trim(),
    clientName: offered.payload.client,
    plan: offered.payload.plan || "Paket Sewa Studio",
    activatedAt: new Date(now).toISOString(),
    expiresAt: new Date(exp).toISOString(),
    // Keep the anti clock-rollback marker of the current record.
    lastVerifiedAt: Math.max(Number(current?.lastVerifiedAt) || 0, now),
    notes: `Diperpanjang otomatis (${source})`,
  };
}
