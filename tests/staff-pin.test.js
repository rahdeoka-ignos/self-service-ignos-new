import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createAdminSessions, roleForPin, staffPinProblem, staffMayCall, OWNER, STAFF } from "../backend/security.js";
import { canOpenAdminPage, adminLandingPath, STAFF_HOME, STAFF_PAGES } from "../src/utils/adminAccess.js";

const hashPin = (pin) => crypto.createHmac("sha256", "IGNOS_PIN_SALT_2026").update(String(pin).trim()).digest("hex");
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; }, cookie() {}, clearCookie() {} });
const bearer = (token) => ({ authorization: `Bearer ${token}` });

function call(auth, token, method, route) {
  const res = response();
  let allowed = false;
  const req = { method, path: route, headers: token ? bearer(token) : {} };
  auth.middleware(req, res, () => { allowed = true; });
  return { allowed, status: res.statusCode, role: req.adminRole, body: res.body };
}

// What the staff pages call (Kasir, Pesan Softcopy, Printer, Riwayat Cetak, Status Booth, Tarik foto kamera).
const STAFF_CALLS = [
  ["GET", "/security/session"], ["POST", "/security/logout"],
  ["GET", "/sessions"], ["POST", "/sessions"],
  ["GET", "/gdrive-auth-status"], ["GET", "/gdrive-pending-queue"], ["POST", "/gdrive-upload-pending"],
  ["GET", "/latest-session-drive"], ["POST", "/clear-photos"],
  ["GET", "/softcopy/pending"], ["POST", "/softcopy/pending/SES-1/done"],
  ["GET", "/camera-import/config"], ["POST", "/camera-import/scan"], ["GET", "/camera-import/progress"],
  ["POST", "/camera-import/import"], ["POST", "/camera-import/thumbs/warm"], ["GET", "/camera-import/thumb"],
  ["POST", "/upload-photos"],
  ["GET", "/printers"], ["GET", "/system-printers"], ["POST", "/printers/clear-jobs"], ["POST", "/printers/cancel-jobs"],
  ["PUT", "/paper-stock/4r-epson"],
  ["GET", "/print-log"], ["GET", "/print-log/PL-1/thumb"], ["POST", "/print-log/PL-1/reprint"],
  ["GET", "/booths"],
];
// Dashboard, Laporan, Harga, Templates, Identitas, Cabang, Lisensi, Tema, Penyimpanan, PIN and setup routes.
const OWNER_ONLY_CALLS = [
  ["GET", "/reports"], ["GET", "/reports/export"], ["DELETE", "/sessions/SES-1"],
  ["PUT", "/pricing"], ["POST", "/pricing"], ["POST", "/pricing/reset"],
  ["POST", "/templates"], ["PUT", "/templates/t1"], ["DELETE", "/templates/t1"], ["POST", "/categories"],
  ["PUT", "/branding"], ["POST", "/branding/logo"], ["POST", "/branding/reset"],
  ["GET", "/branches"], ["POST", "/branches"], ["PUT", "/branch"],
  ["PUT", "/kiosk-theme"], ["POST", "/kiosk-theme/reset"],
  ["GET", "/storage-stats"], ["POST", "/storage-policy"], ["POST", "/storage-clean"],
  ["POST", "/security/change-pin"], ["GET", "/security/staff-pin"], ["POST", "/security/staff-pin"],
  ["POST", "/gdrive/connect"], ["POST", "/gdrive/disconnect"], ["POST", "/gdrive-trigger-auth"],
  ["PUT", "/softcopy-flow"], ["POST", "/softcopy-flow/test"],
  ["POST", "/printers"], ["PUT", "/printers/p1"], ["DELETE", "/printers/p1"], ["POST", "/printer-status/test-alert"],
  ["GET", "/print-hub/config"], ["PUT", "/print-hub/config"], ["POST", "/print-hub/test"],
  ["GET", "/owner-notify"], ["PUT", "/owner-notify"], ["POST", "/owner-notify/pair"],
  ["GET", "/onboarding"], ["POST", "/onboarding"],
  ["GET", "/camera-import/../reports"], ["GET", "/some-route-added-later"],
];

test("a staff session reaches the operational routes and gets 403 on every owner route", () => {
  const auth = createAdminSessions();
  const staff = auth.issue(response(), STAFF);
  for (const [method, route] of STAFF_CALLS) {
    const r = call(auth, staff, method, route);
    assert.ok(r.allowed, `staff should reach ${method} ${route}`);
    assert.equal(r.role, STAFF);
  }
  for (const [method, route] of OWNER_ONLY_CALLS) {
    const r = call(auth, staff, method, route);
    assert.equal(r.allowed, false, `staff must not reach ${method} ${route}`);
    assert.equal(r.status, 403);
    assert.equal(r.body.staffBlocked, true);
  }
  // HEAD is GET and a trailing slash does not slip past the list
  assert.equal(call(auth, staff, "HEAD", "/reports").status, 403);
  assert.equal(call(auth, staff, "GET", "/reports/").status, 403);
  assert.ok(call(auth, staff, "GET", "/booths/").allowed);
});

test("an owner session (and the old single-PIN session) reaches everything; no session still gets 401", () => {
  const auth = createAdminSessions();
  const owner = auth.issue(response()); // issue() without a role is the owner, as before
  for (const [method, route] of [...STAFF_CALLS, ...OWNER_ONLY_CALLS]) {
    const r = call(auth, owner, method, route);
    assert.ok(r.allowed, `owner should reach ${method} ${route}`);
    assert.equal(r.role, OWNER);
  }
  for (const [method, route] of [["GET", "/booths"], ["GET", "/reports"]]) {
    assert.equal(call(auth, null, method, route).status, 401);
    assert.equal(call(auth, "forged", method, route).status, 401);
  }
  // public kiosk routes stay open for everyone, staff included
  const staff = auth.issue(response(), STAFF);
  for (const token of [null, staff]) assert.ok(call(auth, token, "POST", "/save-print").allowed);
  assert.ok(call(auth, staff, "GET", "/pricing").allowed);
});

test("roles survive the session store: roleOf, clear(role) and expiry", () => {
  let now = 0;
  const auth = createAdminSessions({ now: () => now, ttl: 100 });
  const owner = auth.issue(response(), OWNER);
  const staff = auth.issue(response(), STAFF);
  assert.equal(auth.roleOf({ headers: bearer(owner) }), OWNER);
  assert.equal(auth.roleOf({ headers: { cookie: `ignos_admin=${staff}` } }), STAFF);
  assert.equal(auth.issue(response(), "admin") && auth.roleOf({ headers: bearer(auth.issue(response(), "anything")) }), OWNER);
  auth.clear(STAFF);
  assert.equal(auth.valid({ headers: bearer(staff) }), false);
  assert.equal(auth.valid({ headers: bearer(owner) }), true);
  now = 100;
  assert.equal(auth.roleOf({ headers: bearer(owner) }), null);
});

test("the owner PIN wins, a staff PIN opens staff, and without a staff PIN nothing changes", () => {
  const record = { pinHash: hashPin("2468"), isDefaultPin: false };
  assert.equal(roleForPin(record, hashPin("2468")), OWNER);
  assert.equal(roleForPin(record, hashPin("1357")), null);
  record.staffPinHash = hashPin("1357");
  assert.equal(roleForPin(record, hashPin("1357")), STAFF);
  assert.equal(roleForPin(record, hashPin("2468")), OWNER);
  assert.equal(roleForPin(record, hashPin("0000")), null);
  assert.equal(roleForPin({}, hashPin("1234")), null);
});

test("a staff PIN needs 4-8 digits, a changed owner PIN, and must differ from the owner PIN", () => {
  const owner = { pinHash: hashPin("2468"), isDefaultPin: false };
  assert.equal(staffPinProblem(owner, "1357", hashPin), null);
  assert.match(staffPinProblem(owner, "12", hashPin), /4 hingga 8 digit/);
  assert.match(staffPinProblem(owner, "12ab", hashPin), /4 hingga 8 digit/);
  assert.match(staffPinProblem(owner, "2468", hashPin), /tidak boleh sama/);
  assert.match(staffPinProblem({ pinHash: hashPin("1234"), isDefaultPin: true }, "1357", hashPin), /dari 1234/);
  assert.match(staffPinProblem({ pinHash: hashPin("1234"), isDefaultPin: false }, "1357", hashPin), /dari 1234/);
});

function securityEndpoints(initial) {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const handlers = new Map();
  const adminSessions = createAdminSessions();
  const disk = { record: initial };
  const ctx = {
    path, crypto, __dirname: "mock", DATA_ROOT: "mock", process: { env: { IGNOS_MASTER_KEY: "master-key" } },
    adminSessions, roleForPin, staffPinProblem, OWNER, STAFF, Date,
    app: { get: (p, h) => handlers.set(`GET ${p}`, h), post: (p, h) => handlers.set(`POST ${p}`, h) },
    fs: {
      existsSync: () => disk.record !== null,
      readFileSync: () => JSON.stringify(disk.record),
      writeFileSync: (_f, text) => { disk.record = JSON.parse(text); },
      mkdirSync() {},
    },
  };
  vm.runInNewContext(source.slice(source.indexOf("const SECURITY_FILE"), source.indexOf("// Watch PHOTOS_DIR")), ctx);
  const run = (key, body = {}, req = {}) => {
    const res = response();
    handlers.get(key)({ body, headers: {}, ...req }, res);
    return res;
  };
  return { run, disk, adminSessions };
}

test("PIN endpoints: owner and staff logins, owner sets/changes/removes the staff PIN", () => {
  const { run, disk, adminSessions } = securityEndpoints({ pinHash: hashPin("2468"), isDefaultPin: false });

  // existing install: only the owner PIN, which opens everything as before
  let login = run("POST /api/security/verify-pin", { pin: "2468" });
  assert.equal(login.body.success, true);
  assert.equal(login.body.role, OWNER);
  assert.equal(adminSessions.roleOf({ headers: bearer(login.body.token) }), OWNER);
  assert.equal(run("POST /api/security/verify-pin", { pin: "1357" }).statusCode, 401);
  assert.deepEqual({ ...run("GET /api/security/staff-pin").body }, { hasStaffPin: false, updatedAt: null });

  // setting it needs the current owner PIN and a different PIN
  assert.equal(run("POST /api/security/staff-pin", { currentPin: "0000", newPin: "1357" }).statusCode, 401);
  assert.equal(run("POST /api/security/staff-pin", { newPin: "1357" }).statusCode, 400);
  assert.equal(run("POST /api/security/staff-pin", { currentPin: "2468", newPin: "2468" }).statusCode, 400);
  const set = run("POST /api/security/staff-pin", { currentPin: "2468", newPin: "1357" });
  assert.equal(set.body.success, true);
  assert.equal(disk.record.staffPinHash, hashPin("1357"));
  assert.equal(disk.record.pinHash, hashPin("2468"));
  assert.equal(run("GET /api/security/staff-pin").body.hasStaffPin, true);

  const staffLogin = run("POST /api/security/verify-pin", { pin: "1357" });
  assert.equal(staffLogin.body.role, STAFF);
  assert.equal(staffLogin.body.isDefaultPin, false);
  assert.equal(adminSessions.roleOf({ headers: bearer(staffLogin.body.token) }), STAFF);
  assert.equal(run("POST /api/security/verify-pin", { pin: "2468" }).body.role, OWNER);
  assert.equal(run("GET /api/security/session", {}, { adminRole: STAFF }).body.role, STAFF);

  // the owner PIN may not become the staff PIN
  assert.equal(run("POST /api/security/change-pin", { currentPin: "2468", newPin: "1357" }).statusCode, 400);

  // a new staff PIN logs staff out, the owner stays in
  const owner = run("POST /api/security/verify-pin", { pin: "2468" }).body.token;
  run("POST /api/security/staff-pin", { currentPin: "2468", newPin: "9753" });
  assert.equal(adminSessions.valid({ headers: bearer(staffLogin.body.token) }), false);
  assert.equal(adminSessions.valid({ headers: bearer(owner) }), true);
  assert.equal(run("POST /api/security/verify-pin", { pin: "1357" }).statusCode, 401);
  assert.equal(run("POST /api/security/verify-pin", { pin: "9753" }).body.role, STAFF);

  // removing it: back to a single PIN
  assert.equal(run("POST /api/security/staff-pin", { currentPin: "1111", remove: true }).statusCode, 401);
  assert.equal(run("POST /api/security/staff-pin", { currentPin: "2468", remove: true }).body.hasStaffPin, false);
  assert.equal(disk.record.staffPinHash, undefined);
  assert.equal(run("POST /api/security/verify-pin", { pin: "9753" }).statusCode, 401);
});

test("a default owner PIN cannot get a staff PIN, and the master reset keeps the staff PIN unless it is 1234", () => {
  const fresh = securityEndpoints(null); // no security.json yet: owner PIN 1234
  assert.equal(fresh.run("POST /api/security/verify-pin", { pin: "1234" }).body.role, OWNER);
  const refused = fresh.run("POST /api/security/staff-pin", { currentPin: "1234", newPin: "1357" });
  assert.equal(refused.statusCode, 400);
  assert.match(refused.body.message, /1234/);

  const kept = securityEndpoints({ pinHash: hashPin("2468"), isDefaultPin: false, staffPinHash: hashPin("1357") });
  assert.equal(kept.run("POST /api/security/reset-pin", { recoveryKey: "master-key" }).body.success, true);
  assert.equal(kept.disk.record.pinHash, hashPin("1234"));
  assert.equal(kept.disk.record.staffPinHash, hashPin("1357"));

  const dropped = securityEndpoints({ pinHash: hashPin("2468"), isDefaultPin: false, staffPinHash: hashPin("1234") });
  dropped.run("POST /api/security/reset-pin", { recoveryKey: "master-key" });
  assert.equal(dropped.disk.record.staffPinHash, undefined);
});

test("Kasir with a staff PIN lists today's transactions only, whatever the query asks", () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  let handler;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const sessions = [{ id: "a", date: today }, { id: "b", date: "2020-01-01" }];
  const ctx = { STAFF, Date, Array, Set, readSessions: () => sessions, summarizeSessions: (list) => ({ count: list.length }), webBooking: { connected: () => false }, takesPayments: () => false, app: { get: (_p, h) => { handler = h; } } };
  vm.runInNewContext(source.slice(source.indexOf('app.get("/api/sessions"'), source.indexOf("// ── Period reports")), ctx);
  const run = (adminRole, query) => { const res = response(); handler({ adminRole, query }, res); return res.body; };

  for (const query of [{ all: "true" }, { date: "2020-01-01" }, {}]) {
    const body = run(STAFF, query);
    assert.deepEqual([...body.sessions.map((s) => s.id)], ["a"]);
    assert.deepEqual([...body.allAvailableDates], [today]);
  }
  assert.deepEqual([...run(OWNER, { all: "true" }).sessions.map((s) => s.id)], ["a", "b"]);
  assert.deepEqual([...run(OWNER, { date: "2020-01-01" }).sessions.map((s) => s.id)], ["b"]);
});

test("admin UI: staff see the operational pages only and land on Pesan Softcopy, never the Dashboard", () => {
  assert.equal(STAFF_HOME, "/admin/message");
  for (const page of ["/admin/message", "/admin/cashier", "/admin/printers", "/admin/print-history", "/admin/booths"]) {
    assert.ok(canOpenAdminPage("staff", page), page);
    assert.equal(adminLandingPath("staff", page), page);
  }
  for (const page of ["/admin", "/admin/reports", "/admin/pricing", "/admin/templates", "/admin/templates/new", "/admin/branding",
    "/admin/branches", "/admin/license", "/admin/kiosk-theme", "/admin/storage", "/admin/messages-x", "/admin/cashier-old"]) {
    assert.equal(canOpenAdminPage("staff", page), false, page);
    assert.equal(adminLandingPath("staff", page), "/admin/message");
  }
  for (const role of ["owner", null, undefined]) {
    assert.ok(canOpenAdminPage(role, "/admin/reports"));
    assert.equal(adminLandingPath(role, "/admin"), "/admin");
  }
  // every staff page has a route in the app and a menu entry, so nothing points nowhere
  const routes = fs.readFileSync(new URL("../src/app/routes.tsx", import.meta.url), "utf8");
  const layout = fs.readFileSync(new URL("../src/app/components/AdminLayout.tsx", import.meta.url), "utf8");
  for (const page of STAFF_PAGES) {
    assert.match(routes, new RegExp(`path: "${page}"`));
    assert.match(layout, new RegExp(`path: "${page}"`));
  }
  assert.match(layout, /canOpenAdminPage\(role, item\.path\)/);
  assert.match(fs.readFileSync(new URL("../src/app/components/AdminRouteGuard.tsx", import.meta.url), "utf8"), /canOpenAdminPage\(role, location\.pathname\)/);
});

test("every staff route in the list names a real server route", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  for (const [method, route] of STAFF_CALLS) {
    assert.ok(staffMayCall(`${method} ${route}`));
    const base = route.replace(/\/(SES-1|PL-1|4r-epson)(?=\/|$)/, "/:x").split("/:x")[0];
    assert.match(server, new RegExp(`app\\.${method.toLowerCase()}\\("/api${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), `${method} ${route}`);
  }
});
