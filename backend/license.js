// Kiosk license: POCIP-V1.<base64url JSON payload>.<hex HMAC-SHA256 of the payload part>.
// Verified offline with POCIP_LICENSE_SECRET. Keys are issued (and renewed) from the
// notification server's superadmin panel, which uses the same format and secret.
import crypto from "crypto";

export function verifyLicenseKey(keyStr, secret) {
  if (!keyStr || typeof keyStr !== "string") {
    return { valid: false, error: "Kode lisensi kosong." };
  }
  const parts = keyStr.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "POCIP-V1") {
    return { valid: false, error: "Format kode lisensi tidak valid (Wajib format POCIP-V1)." };
  }
  const [, b64Payload, signature] = parts;
  const expected = crypto.createHmac("sha256", secret).update(b64Payload).digest("hex");
  const given = Buffer.from(signature.toLowerCase());
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, Buffer.from(expected))) {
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
export function installedLicenseExp(record, secret) {
  if (!record?.licenseKey) return null;
  const v = verifyLicenseKey(record.licenseKey, secret);
  return v.valid ? Number(v.payload.exp) : null;
}

/**
 * A key offered by the notification server or the print hub (automatic renewal).
 * Returns the license record to install, or null when the key is invalid, already
 * expired, or does not end later than the installed one. Never throws.
 */
export function chooseNewerLicense({ current, offeredKey, secret, now = Date.now(), source = "server" }) {
  const offered = verifyLicenseKey(offeredKey, secret);
  if (!offered.valid) return null;
  const exp = Number(offered.payload.exp);
  if (!Number.isFinite(exp) || exp <= now) return null;
  const currentExp = installedLicenseExp(current, secret);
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
