import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeCancelRequest, windowsCancelScript, cupsCancelArgs, cancelMessage } from "../backend/printCancel.js";
import { cancelHubJobs, HUB_TOKEN_HEADER } from "../backend/printHub.js";

const PRINTERS = ["EPSON L8050 Series", "Microsoft Print to PDF"];

test("a cancel request names a printer on this computer and optional job ids", () => {
  assert.deepEqual(normalizeCancelRequest({ printerName: "epson l8050 series" }, PRINTERS), { printerName: "EPSON L8050 Series", jobIds: [] });
  assert.deepEqual(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: [7, 7, 9] }, PRINTERS), { printerName: "EPSON L8050 Series", jobIds: [7, 9] });
  assert.match(normalizeCancelRequest({}, PRINTERS).error, /Pilih printer/);
  assert.match(normalizeCancelRequest({ printerName: "Kantor HP" }, PRINTERS).error, /tidak ditemukan/);
  assert.match(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: ["1; rm"] }, PRINTERS).error, /tidak valid/);
  assert.match(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: [-1] }, PRINTERS).error, /tidak valid/);
});

test("the printer name never reaches PowerShell as code", () => {
  const evil = "EPSON'; Remove-Item C:\\ -Recurse; '";
  const script = windowsCancelScript(evil, [3, 4]);
  assert.equal(script.includes("Remove-Item C:"), false);
  assert.ok(script.includes(Buffer.from(evil, "utf8").toString("base64")));
  assert.match(script, /\$ids = @\(3,4\)/);
  assert.match(windowsCancelScript("EPSON L8050 Series"), /\$ids = @\(\)/);
});

test("CUPS cancels one queue: all jobs or the chosen ones", () => {
  assert.deepEqual(cupsCancelArgs("EPSON_L8050_Series"), ["-a", "EPSON_L8050_Series"]);
  assert.deepEqual(cupsCancelArgs("EPSON_L8050_Series", [12, 13]), ["EPSON_L8050_Series-12", "EPSON_L8050_Series-13"]);
});

test("staff get a clear result message", () => {
  assert.equal(cancelMessage({ printerName: "EPSON", cancelled: 0 }), 'Tidak ada antrean di printer "EPSON".');
  assert.equal(cancelMessage({ printerName: "EPSON", cancelled: 3 }), '3 cetakan di "EPSON" dibatalkan.');
  assert.match(cancelMessage({ printerName: "EPSON", cancelled: 2, failed: 1, remaining: 1 }), /1 gagal.*Administrator.*1 masih tampil/);
});

test("a booth that prints on the print hub asks the hub to cancel, with the hub token", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ success: true, cancelled: 2, message: "ok" }), { headers: { "Content-Type": "application/json" } });
  };
  const hub = { url: "http://192.168.1.10:5000", token: "t0k3n", name: "Booth 2" };
  const reply = await cancelHubJobs({ hub, printerName: "EPSON L8050 Series", jobIds: [5], fetchImpl: fakeFetch });
  assert.equal(reply.cancelled, 2);
  assert.equal(calls[0].url, "http://192.168.1.10:5000/api/print-hub/cancel-jobs");
  assert.equal(calls[0].init.headers[HUB_TOKEN_HEADER], "t0k3n");
  assert.deepEqual(JSON.parse(calls[0].init.body), { printerName: "EPSON L8050 Series", jobIds: [5], kiosk: "Booth 2" });
});

test("the hub's cancel route is protected by the hub token, not open", () => {
  const security = fs.readFileSync(new URL("../backend/security.js", import.meta.url), "utf8");
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(security, /"POST \/print-hub\/cancel-jobs"/);
  assert.match(server, /app\.post\("\/api\/print-hub\/cancel-jobs", \(req, res, next\) => requireHubToken\(req, res, next\)/);
  // admin route needs the PIN session (it is in the staff list, not in the public list)
  const publicList = security.slice(security.indexOf("const publicRoutes"), security.indexOf("const staffRoutes"));
  assert.doesNotMatch(publicList, /"POST \/printers\/cancel-jobs"/);
});

test("PowerShell's CLIXML error becomes one readable line", async () => {
  const { cleanPowerShellError } = await import("../backend/printCancel.js");
  const clixml = '#< CLIXML\n<Objs Version="1.1.0.1"><S S="Error">Get-PrintJob : The specified server does not exist, or the printer name is invalid._x000D__x000A_</S><S S="Error">At line:5 char:11_x000D__x000A_</S></Objs>';
  assert.equal(cleanPowerShellError(clixml), "Get-PrintJob : The specified server does not exist, or the printer name is invalid.");
  assert.equal(cleanPowerShellError("Access denied\nmore"), "Access denied");
});

// ── "Batalkan cetak" for one print in Riwayat Cetak ─────────────────────────
import { cupsJobRef, windowsJobIdsFor, printQueueState, unprintedEntries, cancelBlocker, cancelledRecord, CANCEL_WINDOW_MS } from "../backend/printCancel.js";
import { hubJobRef } from "../backend/printHub.js";
import { staffMayCall } from "../backend/security.js";

const AT = "2026-12-04T02:00:00.000Z";
const NOW = Date.parse(AT) + 60_000;
const sent = (job, extra = {}) => ({ id: "e1", at: AT, filename: "print-4r-1.png", status: "submitted", job, ...extra });

test("lp's request id becomes the job reference of a print", () => {
  assert.deepEqual(cupsJobRef("EPSON_L8050_Series-12"), { printerName: "EPSON_L8050_Series", jobIds: [12] });
  assert.deepEqual(cupsJobRef("Canon-SELPHY-CP1500-7"), { printerName: "Canon-SELPHY-CP1500", jobIds: [7] });
  assert.equal(cupsJobRef(null), null);
  assert.equal(cupsJobRef("no id here"), null);
});

test("Windows: the spooler jobs of one file, never a job another entry already owns", () => {
  const jobs = [
    { Id: 4, PrinterName: "EPSON L8050 Series", DocumentName: "C:\kiosk\photos\print-4r-1.png" },
    { Id: 5, PrinterName: "EPSON L8050 Series", DocumentName: "print-4r-1.png" },
    { Id: 6, PrinterName: "EPSON L8050 Series", DocumentName: "print-4r-2.png" },
    { Id: 7, PrinterName: "Microsoft Print to PDF", DocumentName: "print-4r-1.png" },
  ];
  const job = { printerName: "epson l8050 series", documentName: "print-4r-1.png" };
  assert.deepEqual(windowsJobIdsFor(jobs, job), [4, 5]);
  assert.deepEqual(windowsJobIdsFor(jobs, job, [4]), [5]); // id 4 belongs to the earlier print of the same file
  assert.deepEqual(windowsJobIdsFor([], job), []); // already printed and gone
});

test("a print is queued, printing or done depending on the live queue", () => {
  const local = { via: "local", printerName: "EPSON L8050 Series", documentName: "print-4r-1.png", jobIds: [5] };
  const win = (JobStatus, PagesPrinted = 0) => [{ name: "EPSON L8050 Series", jobs: [{ Id: 5, DocumentName: "print-4r-1.png", JobStatus, PagesPrinted }] }];
  assert.deepEqual(printQueueState(sent(local), win(0), { now: NOW }), { state: "queued", jobIds: [5] });
  assert.equal(printQueueState(sent(local), win("Normal"), { now: NOW }).state, "queued");
  assert.equal(printQueueState(sent(local), win(0x10), { now: NOW }).state, "printing"); // JOB_STATUS_PRINTING as a number
  assert.equal(printQueueState(sent(local), win("Printing, Retained"), { now: NOW }).state, "printing");
  assert.equal(printQueueState(sent(local), win(0, 1), { now: NOW }).state, "printing"); // a page already out
  assert.equal(printQueueState(sent(local), [{ name: "EPSON L8050 Series", jobs: [] }], { now: NOW }).state, "done");
  // a reused id on another document after a spooler restart is not this print
  assert.equal(printQueueState(sent(local), [{ name: "EPSON L8050 Series", jobs: [{ Id: 5, DocumentName: "other.png" }] }], { now: NOW }).state, "done");

  // CUPS has no per-job state: the oldest job of a printing printer is the one on paper
  const cups = { via: "local", printerName: "EPSON_L8050_Series", jobIds: [13] };
  const queue = (isPrinting) => [{ name: "EPSON_L8050_Series", isPrinting, jobs: [{ Id: 12 }, { Id: 13 }] }];
  assert.equal(printQueueState(sent(cups), queue(true), { now: NOW }).state, "queued");
  assert.equal(printQueueState(sent({ ...cups, jobIds: [12] }), queue(true), { now: NOW }).state, "printing");
  assert.equal(printQueueState(sent({ ...cups, jobIds: [12] }), queue(false), { now: NOW }).state, "queued");
});

test("prints that cannot be matched to the queue are never offered for cancelling", () => {
  const local = { via: "local", printerName: "EPSON L8050 Series", jobIds: [5] };
  const printers = [{ name: "EPSON L8050 Series", jobs: [{ Id: 5 }] }];
  assert.equal(printQueueState(sent(null), printers, { now: NOW }).state, "unknown"); // printed before this feature
  assert.equal(printQueueState(sent({ ...local, jobIds: null }), printers, { now: NOW }).state, "unknown"); // id still being looked up
  assert.equal(printQueueState(sent(local), null, { now: NOW }).state, "unknown"); // queue unreadable
  assert.equal(printQueueState(sent(local), [{ name: "Other", jobs: [] }], { now: NOW }).state, "unknown");
  assert.equal(printQueueState(sent(local), printers, { now: Date.parse(AT) + CANCEL_WINDOW_MS + 1 }).state, "done"); // too old
  assert.equal(printQueueState(sent({ ...local, jobIds: [] }), printers, { now: NOW }).state, "done"); // already gone when looked up
  for (const status of ["failed", "skipped", "cancelled"]) assert.equal(printQueueState(sent(local, { status }), printers, { now: NOW }).state, null);
});

test("only a sent, tracked print may be cancelled", () => {
  assert.match(cancelBlocker(null), /tidak ditemukan/);
  assert.match(cancelBlocker(sent({ via: "local" }, { status: "cancelled" })), /sudah dibatalkan/);
  assert.match(cancelBlocker(sent({ via: "local" }, { status: "failed" })), /Hanya cetakan yang sudah terkirim/);
  assert.match(cancelBlocker(sent(null)), /sebelum fitur pembatalan/);
  assert.equal(cancelBlocker(sent({ via: "local", jobIds: [1] })), null);
});

test("the history says when it was cancelled and, honestly, what may still come out", () => {
  const now = new Date("2026-12-04T02:05:00.000Z");
  const queued = cancelledRecord({ state: "queued", now });
  assert.deepEqual(queued, { status: "cancelled", cancelledAt: "2026-12-04T02:05:00.000Z", cancelledWhile: "queued", cancelNote: "Dihapus dari antrean sebelum dicetak." });
  assert.match(cancelledRecord({ state: "printing", now }).cancelNote, /bisa tetap keluar/);
  assert.match(cancelledRecord({ state: "queued", remaining: 1, now }).cancelNote, /Menghapus/);
});

test("a hub's job reference is checked before the kiosk stores it", () => {
  assert.deepEqual(hubJobRef({ printerName: "EPSON_L8050_Series", jobIds: [12, "x", -1] }), { via: "hub", printerName: "EPSON_L8050_Series", jobIds: [12] });
  assert.deepEqual(hubJobRef({ printerName: "EPSON L8050", jobIds: null, documentName: "hub-1.png" }), { via: "hub", printerName: "EPSON L8050", jobIds: null, documentName: "hub-1.png" });
  assert.equal(hubJobRef(undefined), null); // older hub
  assert.equal(hubJobRef({ jobIds: [1] }), null);
});

test("staff (Kasir) may cancel a print from Riwayat Cetak", () => {
  assert.equal(staffMayCall("POST /print-log/0d6c1d3e-1111-4222-8333-944455556666/cancel"), true);
  assert.equal(staffMayCall("GET /print-log/queue"), true);
});

// ── "Bersihkan Semua Printer" on a booth that prints on the print hub ───────
import { clearHubQueues, clearHubMessage } from "../backend/printHub.js";

test("a booth clears the hub's queues printer by printer, with the hub token", async () => {
  const calls = [];
  const hub = { url: "http://192.168.1.10:5000", token: "t0k3n-t0k3n-t0k3n", name: "Booth 2" };
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    const json = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/status")) {
      return json({ success: true, printers: [
        { name: "EPSON_L8050_Series", jobsCount: 2, jobs: [{ Id: 1 }, { Id: 2 }] },
        { name: "Struk", jobsCount: 0, jobs: [] },
      ] });
    }
    return json({ success: true, cancelled: 2, failed: 0, remaining: 0 });
  };
  const reply = await clearHubQueues({ hub, fetchImpl: fakeFetch });
  assert.equal(reply.cancelled, 2);
  assert.equal(reply.message, "2 cetakan di pusat print dibatalkan.");
  assert.equal(calls.length, 2); // status, then only the printer that has jobs
  assert.equal(calls[1].url, "http://192.168.1.10:5000/api/print-hub/cancel-jobs");
  assert.equal(calls[1].init.headers[HUB_TOKEN_HEADER], hub.token);
  assert.deepEqual(JSON.parse(calls[1].init.body), { printerName: "EPSON_L8050_Series", jobIds: [], kiosk: "Booth 2" });
});

test("clearing the hub says when there was nothing, and fails loudly when the hub refuses", async () => {
  assert.equal(clearHubMessage({ busy: 0, cancelled: 0 }), "Tidak ada antrean di printer pusat print.");
  assert.match(clearHubMessage({ busy: 1, cancelled: 1, failed: 1, remaining: 1 }), /1 gagal.*1 masih/);
  const hub = { url: "http://hub:5000", token: "t0k3n-t0k3n-t0k3n", name: "Booth 2" };
  const refusing = async (url) => url.endsWith("/status")
    ? new Response(JSON.stringify({ success: true, printers: [{ name: "EPSON", jobsCount: 1 }] }), { headers: { "Content-Type": "application/json" } })
    : new Response(JSON.stringify({ success: false, error: "Printer tidak ditemukan" }), { status: 400, headers: { "Content-Type": "application/json" } });
  await assert.rejects(clearHubQueues({ hub, fetchImpl: refusing }), /EPSON: Printer tidak ditemukan/);
});

test("the clear-queue route forwards to the hub on a booth", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const route = server.slice(server.indexOf('app.post("/api/printers/clear-jobs"'), server.indexOf("// Cancel what is still queued on ONE printer"));
  assert.match(route, /hub\.role === "kiosk"[\s\S]*clearHubQueues\(\{ hub \}\)/);
});

test("only prints still waiting for paper give their sheets back", () => {
  const at = new Date(NOW - 60_000).toISOString();
  const entry = (id, jobIds, more = {}) => ({ id, status: "submitted", at, job: { via: "local", printerName: "EPSON L8050 Series", jobIds }, ...more });
  const list = [entry("printing", [4]), entry("waiting", [5]), entry("two", [6, 7]), entry("half", [3, 8]), entry("done", [2]), entry("again", [9], { paperReturned: true }),
    { ...entry("hub", [5]), job: { via: "hub", printerName: "EPSON L8050 Series", jobIds: [5] } }, { ...entry("a4", [5]), job: { via: "local", printerName: "EPSON L3250", jobIds: [5] } }];
  const printers = [{ name: "EPSON L8050 Series", jobs: [{ Id: 4, JobStatus: 0x10 }, ...[5, 6, 7, 8, 9].map((Id) => ({ Id, JobStatus: 0 }))] }, { name: "EPSON L3250", jobs: [{ Id: 5, JobStatus: 0 }] }];
  const ids = (jobIds) => unprintedEntries(list, printers, { printerName: "epson l8050 series", jobIds }, { now: NOW }).map((e) => e.id);
  assert.deepEqual(ids([]), ["waiting", "two"]);
  assert.deepEqual(ids([5]), ["waiting"]);
  assert.deepEqual(ids([6]), []); // one of its two jobs stays in the queue
});
