import test from "node:test";
import { parseSessionStart, cleanCustomerName } from "../backend/sessionCustomer.js";
import { filesToUpload } from "../backend/driveCloud.js";
import { isWorkSheet } from "../backend/sessionReceipts.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { transform } from "esbuild";
import { createAdminSessions, roleForPin, staffPinProblem, OWNER, STAFF } from "../backend/security.js";
import { childPath, writeJsonAtomic } from "../backend/safety.js";
import { priceKioskSession, reportPrints, reportSoftcopy, applyBranchPrices } from "../backend/pricing.js";
import { createQueueUploader } from "../backend/uploadQueue.js";
import { sessionFolderName } from "../backend/sessionFolder.js";
import { witaStamp } from "../backend/boothResults.js";
import { cupsJobRef, windowsJobIdsFor } from "../backend/printCancel.js";
import { cleanInstagram } from "../backend/transactionSync.js";

const pricing = {
  session: { basePrice: 100000, includedPeople: 2, extraPersonPrice: 15000, softcopyCharge: 25000 },
  prints: { print4rPrice: 10000, printA4Price: 20000 },
  keychains: [{ id: "metal", name: "Metal", price: 30000 }],
  idCards: [{ id: "portrait-full", name: "ID Card Portrait", subtitle: "Full Foto", price: 35000 }],
  addons: [{ id: "4r-print", title: "Cetak Foto 4R", price: 10000 }, { id: "bingkai-a4", title: "Bingkai A4", price: 40000 }],
};
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; }, cookie() {}, clearCookie() {} });

test("admin endpoints reject missing/forged tokens, including mutations", () => {
  const auth = createAdminSessions();
  for (const [method, route] of [["GET", "/sessions"], ["POST", "/storage-clean"], ["PUT", "/pricing"], ["POST", "/camera-import/import"], ["DELETE", "/templates/1"]]) {
    for (const headers of [{}, { authorization: "Bearer forged" }]) {
      const res = response();
      auth.middleware({ method, path: route, headers }, res, () => assert.fail("Unauthorized request allowed"));
      assert.equal(res.statusCode, 401);
    }
  }
});

test("server sessions expire, support authenticated image cookies, and revoke", () => {
  let now = 100;
  const auth = createAdminSessions({ now: () => now, ttl: 50 });
  const token = auth.issue(response());
  const req = { headers: { authorization: `Bearer ${token}` } };
  assert.ok(auth.valid(req));
  assert.ok(auth.valid({ headers: { cookie: `ignos_admin=${token}` } }));
  now = 150;
  assert.equal(auth.valid(req), false);
  const second = { headers: { authorization: `Bearer ${auth.issue(response())}` } };
  auth.revoke(second, response());
  assert.equal(auth.valid(second), false);
});

test("public kiosk operations remain available without admin login", () => {
  const auth = createAdminSessions();
  for (const [method, route] of [["GET", "/templates"], ["GET", "/photos"], ["POST", "/save-print"], ["POST", "/upload-session-gdrive"]]) {
    let allowed = false;
    auth.middleware({ method, path: route, headers: {} }, response(), () => { allowed = true; });
    assert.ok(allowed);
  }
});

test("paths cannot escape via traversal, absolute paths, Windows separators or ADS", () => {
  for (const name of ["..", ".", "../data", "..\\data", "C:\\data", "/data", "2026-11-13/../../data", "file:stream", ".. ", "name.", "NUL", "CON.png", ""]) {
    assert.throws(() => childPath(process.cwd(), name));
  }
  assert.equal(childPath(process.cwd(), "2026-11-13"), path.join(process.cwd(), "2026-11-13"));
});

test("kiosk computes current base/extra people pricing instead of client overrides", () => {
  const result = priceKioskSession({ peopleCount: 4, basePrice: 1, makeStory: true }, pricing);
  assert.equal(result.basePrice, 130000);
  assert.equal(result.totalPrice, 130000);
});

test("variant prices, A4, 4R and softcopy come from server configuration", () => {
  const result = priceKioskSession({ peopleCount: 2, makeStory: false, a4Count: 1, extraCharge: 1, miscAddons: [
    { productId: "portrait-full", kind: "idcard", qty: 1, price: 1 },
    { productId: "metal", kind: "keychain", qty: 2 },
    { productId: "4r-print", kind: "addon", qty: 3 },
  ] }, pricing);
  assert.equal(result.addonsTotal, 125000);
  assert.equal(result.totalPrice, 270000);
});

test("zero prices remain zero and invalid or unknown items fail closed", () => {
  const free = { ...pricing, session: { basePrice: 0, includedPeople: 2, extraPersonPrice: 0, softcopyCharge: 0 } };
  assert.equal(priceKioskSession({ peopleCount: 4, makeStory: false }, free).totalPrice, 0);
  assert.throws(() => priceKioskSession({ miscAddons: [{ productId: "missing", qty: 1 }] }, pricing));
  assert.throws(() => priceKioskSession({ peopleCount: -1 }, pricing));
  assert.throws(() => priceKioskSession({ a4Count: 1.5 }, pricing));
  assert.equal(priceKioskSession({ peopleCount: 2, makeStory: false }, pricing, true).basePrice, 0);
});

test("legacy in-progress kiosk selections resolve configured variant prices", () => {
  const result = priceKioskSession({ miscAddons: [{ name: "ID Card Portrait - Full Foto", qty: 1 }, { name: "Bingkai A4 - Putih", qty: 1 }] }, pricing);
  assert.equal(result.addonsTotal, 75000);
});

test("reports include additional cashier prints without inventing softcopy revenue", () => {
  assert.deepEqual(reportPrints({ prints: { regular: 2, bonus: 0, total: 5 } }), { regular: 5, bonus: 0 });
  assert.deepEqual(reportPrints({ prints: { regular: 4, bonus: 4, total: 8 } }), { regular: 4, bonus: 4 });
  assert.deepEqual(reportSoftcopy({ makeStory: false, softcopyType: "none", softcopyCharge: 0 }), { free: false, paid: false, revenue: 0 });
  assert.equal(reportSoftcopy({ softcopyType: "paid", softcopyCharge: 0 }).revenue, 0);
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), "tests", "queue-fixture-"));
  t.after(() => {
    const resolved = path.resolve(root);
    assert.equal(path.dirname(resolved), path.join(process.cwd(), "tests"));
    assert.ok(path.basename(resolved).startsWith("queue-fixture-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const queueDir = path.join(root, "queue"), archiveDir = path.join(root, "archive");
  fs.mkdirSync(path.join(queueDir, "session"), { recursive: true });
  fs.mkdirSync(archiveDir);
  const folder = path.join(queueDir, "session");
  for (const name of ["one.jpg", "two.jpg", "receipt.pdf"]) fs.writeFileSync(path.join(folder, name), "fixture");
  writeJsonAtomic(path.join(folder, "session_info.json"), { id: "session-id", date: "2026-11-13", customerName: "Test", files: ["one.jpg", "two.jpg", "receipt.pdf"] });
  return { queueDir, archiveDir, folder };
}

test("partial Drive failure retains files and retries only unfinished files in the same folder", async (t) => {
  const f = fixture(t);
  let first = true, creates = 0;
  const batches = [];
  const upload = createQueueUploader({ ...f,
    createFolder: async () => { creates++; return { folderId: "drive-id", webViewLink: "mock" }; },
    updateSession() {},
    uploadFiles: async (files, folderId, progress) => {
      assert.equal(folderId, "drive-id");
      batches.push(files.map((p) => path.basename(p)));
      if (first) {
        first = false;
        await progress(1, 3, "one.jpg", "done");
        throw new Error("Mock network failure");
      }
      for (const file of files) await progress(0, 0, path.basename(file), "done");
    },
  });
  await assert.rejects(upload("session"), /network failure/);
  assert.ok(fs.existsSync(path.join(f.folder, "one.jpg")));
  assert.ok(fs.existsSync(path.join(f.folder, "two.jpg")));
  await upload("session");
  assert.equal(creates, 1);
  assert.deepEqual(batches[1], ["two.jpg", "receipt.pdf"]);
  assert.ok(fs.existsSync(path.join(f.archiveDir, "2026-11-13", "session", "receipt.pdf")));
});

test("archive failure never deletes local photos and retry does not upload again", async (t) => {
  const f = fixture(t);
  let failArchive = true;
  const batches = [];
  const upload = createQueueUploader({ ...f,
    io: { ...fs, renameSync(from, to) { if (failArchive) throw new Error("Mock locked archive"); fs.renameSync(from, to); } },
    createFolder: async () => ({ folderId: "drive-id" }), updateSession() {},
    uploadFiles: async (files, _id, progress) => {
      batches.push(files.length);
      for (const file of files) await progress(0, 0, path.basename(file), "done");
    },
  });
  await assert.rejects(upload("session"), /locked archive/);
  assert.ok(fs.existsSync(path.join(f.folder, "receipt.pdf")));
  failArchive = false;
  await upload("session");
  assert.deepEqual(batches, [3, 0]);
});

test("a booth of a print hub drops uploaded files once the whole session is in Drive", async (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.folder, "raw-only-local.jpg"), "fixture"); // not chosen for Drive (Isi upload)
  let first = true, deleteOn = true;
  const updates = [];
  const upload = createQueueUploader({ ...f,
    deleteUploaded: () => deleteOn,
    createFolder: async () => ({ folderId: "drive-id" }),
    updateSession: (_id, changes) => updates.push(changes),
    uploadFiles: async (files, _id, progress) => {
      if (first) {
        first = false;
        await progress(1, 3, "one.jpg", "done");
        throw new Error("Mock network failure");
      }
      for (const file of files) await progress(0, 0, path.basename(file), "done");
    },
  });
  await assert.rejects(upload("session"), /network failure/);
  assert.ok(fs.existsSync(path.join(f.folder, "one.jpg")), "nothing is removed while the session is only partly uploaded");

  const result = await upload("session");
  assert.equal(result.localDeleted, 3);
  const archived = path.join(f.archiveDir, "2026-11-13", "session");
  for (const name of ["one.jpg", "two.jpg", "receipt.pdf"]) assert.equal(fs.existsSync(path.join(archived, name)), false);
  assert.ok(fs.existsSync(path.join(archived, "raw-only-local.jpg")), "files not uploaded stay");
  const meta = JSON.parse(fs.readFileSync(path.join(archived, "session_info.json"), "utf8"));
  assert.deepEqual(meta.localDeleted, ["one.jpg", "two.jpg", "receipt.pdf"]);
  assert.equal(updates.at(-1).localFilesDeleted, 3);
});

test("without the switch (or without a print hub) uploaded files stay in the archive", async (t) => {
  const f = fixture(t);
  const upload = createQueueUploader({ ...f, deleteUploaded: () => false,
    createFolder: async () => ({ folderId: "drive-id" }), updateSession() {},
    uploadFiles: async (files, _id, progress) => { for (const file of files) await progress(0, 0, path.basename(file), "done"); },
  });
  assert.equal((await upload("session")).localDeleted, 0);
  assert.ok(fs.existsSync(path.join(f.archiveDir, "2026-11-13", "session", "one.jpg")));
});

test("concurrent retries for one queue folder are rejected", async (t) => {
  const f = fixture(t);
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const upload = createQueueUploader({ ...f, createFolder: async () => { await blocked; throw new Error("mock stop"); }, uploadFiles() {}, updateSession() {} });
  const first = upload("session");
  await assert.rejects(upload("session"), /sedang diunggah/);
  release();
  await assert.rejects(first, /mock stop/);
});

test("Google Drive batch rejects partial failures and missing local files", async () => {
  const source = fs.readFileSync(new URL("../gdrive.js", import.meta.url), "utf8");
  const ctx = { fs: { existsSync: (p) => p !== "missing.jpg" }, path, uploadFileToDrive: async (p) => { if (p === "bad.jpg") throw new Error("mock"); return { id: "ok" }; } };
  vm.runInNewContext(source.slice(source.indexOf("export async function uploadMultipleFiles")).replace("export ", ""), ctx);
  await assert.rejects(ctx.uploadMultipleFiles(["ok.jpg", "bad.jpg", "missing.jpg"], "mock"), /2 file gagal/);
});

test("receipt without a thermal printer profile is kept silently; photo products still report the missing profile", async () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  let handler;
  const printed = [];
  const logged = [];
  const used = [];
  const ctx = {
    path, cupsJobRef, windowsJobIdsFor, parseSessionStart, cleanCustomerName, printLog: { list: () => [], update() {} }, fetchWindowsPrinterStatus: async () => ({ success: true, jobs: [] }), console,
    IS_WINDOWS: true, PRINT_HUB_JSON: "unused", recordPrint: (e) => logged.push(e), paperStock: { consume: (id, n) => used.push([id, n]) }, readHubConfig: () => ({ role: "off" }),
    hasInset: () => false, applyPrintInset: async () => { throw new Error("unused"); }, removeQuietly() {},
    app: { post(_route, _middleware, fn) { handler = fn; } }, upload: { single() {} },
    findPrinterProfile: () => null, // studio has no printer profiles at all
    print: async (file) => { printed.push(file); },
  };
  vm.runInNewContext(source.slice(source.indexOf("async function autoPrintFile"), source.indexOf("let latestDriveSession")), ctx);

  const receipt = response();
  await handler({ file: { path: "struk.pdf", filename: "struk.pdf" }, query: { printProfile: "struk" } }, receipt);
  assert.equal(receipt.statusCode, 200);
  assert.equal(receipt.body.success, true);
  assert.equal(receipt.body.printStatus, "skipped");
  assert.equal(receipt.body.saved, true);

  const photo = response();
  await handler({ file: { path: "4r.png", filename: "4r.png" }, query: { printProfile: "4r" } }, photo);
  assert.equal(photo.statusCode, 502);
  assert.match(photo.body.error, /Profil printer untuk 4r belum dikonfigurasi/);
  assert.deepEqual(printed, []);
  // both land in Riwayat Cetak so staff can see them
  assert.deepEqual(logged.map((e) => [e.filename, e.productType, e.status]), [["struk.pdf", "struk", "skipped"], ["4r.png", "4r", "failed"]]);
});

test("print API waits for driver submission and returns failure while retaining saved file", async () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  let handler, fail = true;
  const cupsCalls = [];
  const logged = [];
  const used = [];
  const ctx = { path, cupsJobRef, windowsJobIdsFor, parseSessionStart, cleanCustomerName, printLog: { list: () => [], update() {} }, fetchWindowsPrinterStatus: async () => ({ success: true, jobs: [] }), console, IS_WINDOWS: true, PRINT_HUB_JSON: "unused", recordPrint: (e) => logged.push(e), paperStock: { consume: (id, n) => used.push([id, n]) }, readHubConfig: () => ({ role: "off" }), hasInset: () => false, applyPrintInset: async () => { throw new Error("unused"); }, removeQuietly() {}, app: { post(_route, _middleware, fn) { handler = fn; } }, upload: { single() {} }, findPrinterProfile: () => ({ id: "4r-mock", printerName: "Mock", copies: 1 }), print: async () => { if (fail) throw new Error("mock offline"); }, cupsPrint: async (file, opts) => { cupsCalls.push([file, opts.printer, opts.copies]); if (fail) throw new Error("mock offline"); } };
  vm.runInNewContext(source.slice(source.indexOf("async function autoPrintFile"), source.indexOf("let latestDriveSession")), ctx);
  const request = { file: { path: "fixture.png", filename: "fixture.png" }, query: { printProfile: "4r" } };
  const failure = response();
  await handler(request, failure);
  assert.equal(failure.statusCode, 502);
  assert.equal(failure.body.saved, true);
  assert.equal(failure.body.printStatus, "failed");
  fail = false;
  const success = response();
  await handler(request, success);
  assert.equal(success.body.printStatus, "submitted");
  assert.equal(cupsCalls.length, 0);
  // macOS: same contract, but the job goes through CUPS
  ctx.IS_WINDOWS = false;
  const mac = response();
  await handler(request, mac);
  assert.equal(mac.body.printStatus, "submitted");
  assert.deepEqual(cupsCalls, [["fixture.png", "Mock", 1]]);
  fail = true;
  const macFailure = response();
  await handler(request, macFailure);
  assert.equal(macFailure.statusCode, 502);
  assert.equal(macFailure.body.saved, true);
  const missing = response();
  await handler({ query: {} }, missing);
  assert.equal(missing.statusCode, 400);
  assert.deepEqual(logged.map((e) => e.status), ["failed", "submitted", "submitted", "failed"]);
  assert.equal(logged[0].error, "mock offline");
  // sheets are counted only for prints the printer accepted (Windows + macOS successes)
  assert.deepEqual(used, [["4r-mock", 1], ["4r-mock", 1]]);
});

test("PIN endpoints reject former master credentials and issue sessions only for the configured PIN", () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const handlers = new Map();
  const adminSessions = createAdminSessions();
  const record = { pinHash: crypto.createHmac("sha256", "IGNOS_PIN_SALT_2026").update("12345678").digest("hex"), isDefaultPin: false };
  const ctx = { path, crypto, __dirname: "mock", DATA_ROOT: "mock", process: { env: {} }, adminSessions, roleForPin, staffPinProblem, OWNER, STAFF,
    app: { get: (p, h) => handlers.set(p, h), post: (p, h) => handlers.set(p, h) },
    fs: { existsSync: () => true, readFileSync: () => JSON.stringify(record) },
  };
  vm.runInNewContext(source.slice(source.indexOf("const SECURITY_FILE"), source.indexOf("// Watch PHOTOS_DIR")), ctx);
  for (const pin of ["888888", "IGNOS-MASTER-ADMIN-RESET"]) {
    const res = response();
    handlers.get("/api/security/verify-pin")({ body: { pin } }, res);
    assert.equal(res.statusCode, 401);
  }
  const valid = response();
  handlers.get("/api/security/verify-pin")({ body: { pin: "12345678" } }, valid);
  assert.equal(valid.body.success, true);
  assert.ok(adminSessions.valid({ headers: { authorization: `Bearer ${valid.body.token}` } }));
  const reset = response();
  handlers.get("/api/security/reset-pin")({ body: { recoveryKey: "888888" } }, reset);
  assert.equal(reset.statusCode, 403);
});

for (const standalone of [true, false]) test(`kiosk endpoint (${standalone ? "cetak sendiri" : "multi-device"}) stages the receipt, uses configured prices, and records one sale on duplicate requests`, async (t) => {
  const f = fixture(t);
  const photos = path.join(path.dirname(f.queueDir), "photos");
  const thumbs = path.join(path.dirname(f.queueDir), "thumbs");
  fs.mkdirSync(photos); fs.mkdirSync(thumbs);
  fs.writeFileSync(path.join(photos, "camera.jpg"), "fixture");
  fs.writeFileSync(path.join(photos, "receipt.pdf"), "fixture");
  fs.writeFileSync(path.join(photos, "struk-tambahan-Test.pdf"), "fixture");
  let handler, sessions = [];
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const ctx = { app: { post: (_p, h) => { handler = h; } }, fs, path, crypto, Buffer,
    PHOTOS_DIR: photos, THUMBS_DIR: thumbs, UPLOAD_QUEUE_DIR: f.queueDir,
    childPath, writeJsonAtomic, priceKioskSession, nonNegative: (v, fallback = 0) => v == null ? fallback : Number(v),
    branchPricing: () => applyBranchPrices(pricing, "tabanan"), readKioskTheme: () => ({}), effectiveKioskTheme: () => ({ theme: {}, branchTheme: null }), readSessions: () => sessions, writeSessions: (v) => { sessions = v; },
    createSessionFolder: async () => { throw new Error("Mock offline"); },
    updateDriveSession: (id, changes) => Object.assign(sessions.find((s) => s.id === id), changes),
    console: { log() {}, error() {} }, uploadProgress: null, preparingFolders: new Set(), sessionFolderName, printsOnItsOwn: () => standalone,
    activeBranch: () => ({ id: "tabanan", name: "Tabanan" }), cleanInstagram, parseSessionStart, webBooking: { connected: () => false, find: () => null },
    driveCloud: () => ({ settings: { contents: "all" } }), filesToUpload, isWorkSheet,
  };
  vm.runInNewContext(source.slice(source.indexOf('app.post("/api/upload-session-gdrive"'), source.indexOf("async function generateThumbnail")), ctx);
  const id = `KIOSK-${crypto.randomUUID()}`;
  const startedAt = new Date();
  // Own printer: the customer's name and start time; a hub or booth keeps the session id.
  const folder = standalone ? `Test - ${witaStamp(startedAt).time.slice(0, 5)}` : id;
  const req = { body: { sessionId: id, customerName: "Test", sessionStartedAt: startedAt.toISOString(), peopleCount: 4, makeStory: true, instagramUsernames: ["@test.ig", ""], printFiles: ["receipt.pdf", "struk-tambahan-Test.pdf"], miscAddons: [{ productId: "portrait-full", kind: "idcard", name: "ID Card", qty: 1 }] } };
  const first = response(), second = response();
  await Promise.all([handler(req, first), handler(req, second)]);
  assert.equal(first.body.success, true);
  assert.equal(second.body.success, true);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].basePrice, 130000);
  assert.equal(sessions[0].totalPrice, 165000);
  assert.deepEqual([...sessions[0].printFiles].sort(), ["receipt.pdf", "struk-tambahan-Test.pdf"]); // prints, for the owner's "Isi upload" choice
  assert.deepEqual([...sessions[0].localOnlyFiles], ["struk-tambahan-Test.pdf"]); // the staff's sheet stays on this computer
  assert.ok(fs.existsSync(path.join(f.queueDir, folder, "struk-tambahan-Test.pdf")));
  assert.deepEqual([...sessions[0].files].sort(), ["camera.jpg", "receipt.pdf"]);
  assert.ok(sessions[0].files.includes("receipt.pdf"));
  assert.ok(fs.existsSync(path.join(f.queueDir, folder, "camera.jpg")));
  assert.deepEqual(fs.readdirSync(f.queueDir).sort(), [folder, "session"].sort());
  assert.equal(ctx.preparingFolders.size, 0);
  assert.equal(sessions[0].driveStatus, "offline_pending");
  assert.equal(sessions[0].branch, "Tabanan"); // cabang stamped on the sale for per-branch reports
  assert.equal(sessions[0].branchId, "tabanan");
  assert.deepEqual(sessions[0].instagramUsernames, ["test.ig"]); // free softcopy: who posts the Story
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.queueDir, folder, "session_info.json"), "utf8")).branch, "Tabanan");
});

test("cashier endpoint is idempotent and never reports success on disk write failure", () => {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  let handler, sessions = [], failWrite = false;
  const ctx = { app: { post: (_p, h) => { handler = h; } }, readSessions: () => [...sessions], writeSessions: (v) => { if (failWrite) throw new Error("Mock disk failure"); sessions = v; } };
  vm.runInNewContext(source.slice(source.indexOf('app.post("/api/sessions"'), source.indexOf('app.delete("/api/sessions/')), ctx);
  const request = { body: { id: "CASH-one", customerName: "Test", totalPrice: 100000 } };
  handler(request, response()); handler(request, response());
  assert.equal(sessions.length, 1);
  failWrite = true;
  const res = response();
  assert.throws(() => handler({ body: { ...request.body, id: "CASH-two" } }, res), /disk failure/);
  assert.equal(res.body, undefined);
});

test("frontend API sends admin credentials and rejects failed print uploads", async () => {
  const source = fs.readFileSync(new URL("../src/utils/api.ts", import.meta.url), "utf8");
  const compiled = await transform(source, { loader: "ts", format: "cjs" });
  const events = [], calls = [];
  const ctx = { module: { exports: {} }, Headers, URL,
    sessionStorage: { getItem: () => "server-token" },
    window: { location: { href: "http://localhost:5173", hostname: "localhost" }, dispatchEvent: (e) => events.push(e) },
    Event, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    fetch: async (_input, options) => { calls.push(options); return { ok: false, status: 502, json: async () => ({ error: "Mock printer offline" }) }; },
  };
  vm.runInNewContext(compiled.code, ctx);
  await assert.rejects(ctx.module.exports.apiFetch("http://localhost:5000/api/save-print", { method: "POST" }), /printer offline/);
  assert.equal(calls[0].headers.get("Authorization"), "Bearer server-token");
  assert.equal(calls[0].credentials, "include");
  assert.equal(events[0].type, "ignos-print-error");
});

test("a print the server saved but could not send lets the session go on after the pop-up", async () => {
  const source = fs.readFileSync(new URL("../src/utils/api.ts", import.meta.url), "utf8");
  const compiled = await transform(source, { loader: "ts", format: "cjs" });
  const events = [], listeners = {};
  const ctx = { module: { exports: {} }, Headers, URL,
    sessionStorage: { getItem: () => null },
    window: {
      location: { href: "http://localhost:5173", hostname: "localhost" },
      dispatchEvent: (e) => { events.push(e); (listeners[e.type] || []).forEach((fn) => fn(e)); },
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    },
    Event, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    fetch: async () => ({ ok: false, status: 502, json: async () => ({ saved: true, error: "File tersimpan, tetapi pengiriman ke printer gagal: Profil printer untuk 4r belum dikonfigurasi." }) }),
  };
  vm.runInNewContext(compiled.code, ctx);
  const api = ctx.module.exports;
  const save = () => api.apiFetch("http://localhost:5000/api/save-print?printProfile=4r", { method: "POST" });
  assert.equal(await api.printOrKeep(save), false); // not thrown: the arrangement screen keeps going
  assert.equal(events[0].type, "ignos-print-error"); // and the customer still sees why
  assert.match(events[0].detail.message, /belum dikonfigurasi/);
  let closed = false;
  const waiting = api.waitForPrintNoticeClosed().then(() => { closed = true; });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(closed, false);
  api.printNoticeClosed();
  await waiting;
  assert.equal(closed, true);
  await api.waitForPrintNoticeClosed(); // nothing open: resolves at once
  // A file the server did not keep still stops the session.
  ctx.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: "File cetak wajib dikirim." }) });
  await assert.rejects(api.printOrKeep(save), /wajib dikirim/);
});
