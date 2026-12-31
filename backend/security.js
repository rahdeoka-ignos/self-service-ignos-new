import crypto from "node:crypto";

export const OWNER = "owner";
export const STAFF = "staff";

const publicRoutes = new Set([
  "GET /photos", "GET /templates", "GET /categories", "GET /pricing",
  "GET /branding", "GET /branding/effective", "GET /kiosk-theme", "GET /license/status",
  "GET /printer-status", "GET /gdrive-upload-status", "GET /camera-import/events",
  "GET /security/pin-status", "POST /security/verify-pin",
  // Google sends the browser back here after sign-in; it checks a one-use state instead of a session.
  "GET /gdrive/oauth2callback",
  "POST /security/reset-pin", "POST /license/activate",
  "POST /save-print", "POST /upload-session-gdrive",
  // Alur Softcopy: the kiosk reads the flow and sends a just-finished session's link (checks in server.js).
  "GET /softcopy-flow", "POST /softcopy/send",
  // Pengaturan cloud: the customer screen checks whether settings changed (a number only).
  "GET /config-sync/stamp",
  // Nama customer dari import foto: the kiosk takes it when a session starts (its folders are named after it).
  "GET /current-customer",
  // Print hub routes check their own shared token (backend/printHub.js).
  "POST /print-hub/jobs", "GET /print-hub/status", "POST /print-hub/cancel-jobs",
  "POST /print-hub/heartbeat", "GET /print-hub/booths",
  // Kirim ke booth: photos from the hub check the hub token (server.js); the customer screen
  // reports where it is (so the cashier sees a booth in use).
  "POST /print-hub/photos/begin", "POST /kiosk/screen", "GET /kiosk/screen",
  // Several booths, one cashier (backend/boothDesk.js): the hub token again.
  "GET /print-hub/use", "POST /print-hub/photos/clear", "GET /print-hub/sessions",
]);
const publicPatterns = [
  // The bill of a session just made here: anyone at the kiosk sees it, taking money asks for a staff PIN (server.js).
  /^GET \/session-bill\/KIOSK-[a-f0-9-]{36}$/, /^POST \/session-bill\/KIOSK-[a-f0-9-]{36}\/(open|booking|member|pay|whatsapp|receipt|photos|keepsake)$/,
  // Tambahan customer: the list needs a staff PIN and starting one needs the ticket it gave; closing only puts the gallery back.
  /^POST \/session-extras$/, /^POST \/session-extras\/KIOSK-[a-f0-9-]{36}\/start$/, /^POST \/session-extras\/close$/,
  /^(GET|POST) \/print-hub\/session-bill\/KIOSK-[a-f0-9-]{36}(\/[a-z-]+)?$/,
  /^PUT \/print-hub\/photos\/[\w-]+\/\d+$/, /^POST \/print-hub\/photos\/[\w-]+\/(commit|abort)$/];

// What a staff PIN may call: the operational menus only (Kasir, Pesan Softcopy, Printer & Kertas,
// Riwayat Cetak, Status Booth, Tarik foto kamera). Everything else needs the owner PIN, so a route
// added later is owner-only until it is listed here.
const staffRoutes = [
  "GET /security/session", "POST /security/logout",
  // Kasir & E-Receipt (GET /sessions is limited to today for staff in server.js)
  "GET /sessions", "POST /sessions", "GET /web-cashier",
  // Booking web: today's bookings, and payments the web refused
  "GET /web-bookings", /^POST \/session-bill\/[^/]+\/(retry|done)$/,
  // Buka & tutup kasir: staff count the drawer
  "GET /till", /^POST \/till\/(open|move|check|close|dismiss)$/,
  // Taking a payment back: server.js asks for the owner's PIN
  /^POST \/session-bill\/[^/]+\/cancel-payment$/,
  // Sessions of the booths, paid at the cashier
  "GET /booth-sessions", /^(GET|POST) \/booth-bill\/[^/]+\/[^/]+(\/[a-z-]+)?$/,
  // Pesan Softcopy (connecting or disconnecting Google Drive stays with the owner)
  "GET /gdrive-auth-status", "GET /gdrive-pending-queue", "POST /gdrive-upload-pending",
  "GET /latest-session-drive", "POST /clear-photos",
  "GET /softcopy/pending", /^POST \/softcopy\/pending\/[^/]+\/done$/,
  // Tarik foto kamera (also "Kirim ke booth" from the cashier)
  /^(GET|POST) \/camera-import\/[\w-]+(\/[\w-]+)?$/, "POST /upload-photos", "GET /photo-send/targets", /^POST \/photo-send\/[^/]+\/clear$/,
  // Printer & Kertas: watch the queue and refill paper; printer profiles and print hub stay with the owner
  "GET /printers", "GET /system-printers", "POST /printers/clear-jobs", "POST /printers/cancel-jobs",
  /^(PUT|DELETE) \/paper-stock\/[^/]+$/,
  // Riwayat Cetak
  "GET /print-log", "GET /print-log/queue", /^GET \/print-log\/[^/]+\/thumb$/, /^POST \/print-log\/[^/]+\/reprint$/,
  /^GET \/print-log\/[^/]+\/file$/, /^POST \/print-log\/[^/]+\/reveal$/, /^POST \/print-log\/[^/]+\/cancel$/,
  // Hasil booth on the print hub: see and open the backup folder (changing it stays with the owner)
  "GET /booth-results", "POST /booth-results/open",
  // Status Booth
  "GET /booths",
];

export function staffMayCall(route) {
  return staffRoutes.some((r) => (typeof r === "string" ? r === route : r.test(route)));
}

/**
 * Which role a PIN opens. The owner PIN wins, so an install without a staff PIN behaves as before.
 * Both hashes are compared in constant time.
 */
export function roleForPin(record, inputHash) {
  const same = (hash) => typeof hash === "string" && hash.length === inputHash.length
    && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(inputHash));
  if (same(record?.pinHash)) return OWNER;
  if (same(record?.staffPinHash)) return STAFF;
  return null;
}

/** Why a staff PIN cannot be set (null when it can). Hashes come from the server's hashPin. */
export function staffPinProblem(record, newPin, hashPin) {
  if (!/^\d{4,8}$/.test(newPin)) return "PIN staf harus berupa 4 hingga 8 digit angka.";
  if (record.isDefaultPin || record.pinHash === hashPin("1234")) {
    return "Ganti PIN owner dari 1234 dulu, baru atur PIN staf.";
  }
  if (hashPin(newPin) === record.pinHash) return "PIN staf tidak boleh sama dengan PIN owner.";
  return null;
}

export function createAdminSessions({ now = Date.now, ttl = 60 * 60 * 1000 } = {}) {
  const sessions = new Map(); // token -> { expiry, role }
  const tokenFrom = (req) => {
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const cookie = req.headers.cookie?.split("; ").find((v) => v.startsWith("ignos_admin="))?.slice(12);
    return bearer || cookie;
  };
  const sessionOf = (req) => {
    const token = tokenFrom(req);
    const session = sessions.get(token);
    if (!session || session.expiry <= now()) {
      sessions.delete(token);
      return null;
    }
    return session;
  };
  return {
    issue(res, role = OWNER) {
      for (const [token, s] of sessions) if (s.expiry <= now()) sessions.delete(token);
      const token = crypto.randomBytes(32).toString("hex");
      sessions.set(token, { expiry: now() + ttl, role: role === STAFF ? STAFF : OWNER });
      res.cookie("ignos_admin", token, { httpOnly: true, sameSite: "strict", maxAge: ttl, path: "/" });
      return token;
    },
    valid: (req) => Boolean(sessionOf(req)),
    roleOf: (req) => sessionOf(req)?.role ?? null,
    revoke(req, res) {
      sessions.delete(tokenFrom(req));
      res.clearCookie("ignos_admin", { path: "/" });
    },
    /** Ends every session, or only those of one role (a new staff PIN logs staff out, not the owner). */
    clear(role) {
      if (!role) return sessions.clear();
      for (const [token, s] of sessions) if (s.role === role) sessions.delete(token);
    },
    middleware(req, res, next) {
      const route = `${req.method === "HEAD" ? "GET" : req.method} ${req.path.replace(/\/$/, "")}`;
      const session = sessionOf(req);
      req.adminRole = session?.role ?? null;
      if (publicRoutes.has(route) || publicPatterns.some((r) => r.test(route))) return next();
      if (!session) return res.status(401).json({ success: false, error: "Sesi admin berakhir. Masukkan PIN kembali." });
      if (session.role === STAFF && !staffMayCall(route)) {
        return res.status(403).json({ success: false, staffBlocked: true, error: "Menu ini hanya untuk pemilik studio. Masuk dengan PIN owner." });
      }
      return next();
    },
  };
}
