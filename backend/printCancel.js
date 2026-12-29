// Cancel print jobs that are still waiting in one printer's queue. Staff stop a print that is
// going wrong by closing the tray or switching the printer off, then cancel what is queued:
// everything for that printer, or only chosen jobs. Jobs already on paper cannot be undone.

/**
 * Check a cancel request against the printers this computer actually has.
 * @returns {{ printerName: string, jobIds: number[] } | { error: string }}
 */
export function normalizeCancelRequest(body, knownPrinterNames) {
  const printerName = typeof body?.printerName === "string" ? body.printerName.trim() : "";
  if (!printerName) return { error: "Pilih printer yang antreannya dibatalkan." };
  const known = knownPrinterNames.find((n) => n.toLowerCase() === printerName.toLowerCase());
  if (!known) return { error: `Printer "${printerName}" tidak ditemukan di komputer ini.` };
  const raw = body.jobIds === undefined ? [] : body.jobIds;
  if (!Array.isArray(raw) || raw.length > 200 || !raw.every((id) => Number.isInteger(id) && id >= 0)) {
    return { error: "Daftar cetakan yang dibatalkan tidak valid." };
  }
  return { printerName: known, jobIds: [...new Set(raw)] };
}

/**
 * PowerShell for Windows. The printer name travels base64-encoded and the ids are checked
 * integers, so nothing from the request is ever read as PowerShell code.
 * Prints JSON: { cancelled, failed, remaining }.
 */
export function windowsCancelScript(printerName, jobIds = []) {
  const name64 = Buffer.from(printerName, "utf8").toString("base64");
  const ids = jobIds.filter((id) => Number.isInteger(id)).join(",");
  return `
$ProgressPreference = 'SilentlyContinue'
$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${name64}'))
$ids = @(${ids})
$jobs = @(Get-PrintJob -PrinterName $name -ErrorAction Stop)
if ($ids.Count -gt 0) { $jobs = @($jobs | Where-Object { $ids -contains [int]$_.Id }) }
$cancelled = 0; $failed = 0
foreach ($job in $jobs) {
  try { Remove-PrintJob -InputObject $job -ErrorAction Stop; $cancelled++ } catch { $failed++ }
}
Start-Sleep -Milliseconds 400
$left = @(Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue)
if ($ids.Count -gt 0) { $left = @($left | Where-Object { $ids -contains [int]$_.Id }) }
[PSCustomObject]@{ cancelled = $cancelled; failed = $failed; remaining = $left.Count } | ConvertTo-Json -Compress
`;
}

/** Arguments for CUPS `cancel`: one queue's jobs, all or chosen ones. */
export function cupsCancelArgs(queueName, jobIds = []) {
  return jobIds.length ? jobIds.map((id) => `${queueName}-${id}`) : ["-a", queueName];
}

/** Message for staff after cancelling. */
export function cancelMessage({ printerName, cancelled, failed = 0, remaining = 0 }) {
  if (!cancelled && !failed) return `Tidak ada antrean di printer "${printerName}".`;
  const parts = [`${cancelled} cetakan di "${printerName}" dibatalkan.`];
  if (failed) parts.push(`${failed} gagal dibatalkan (butuh hak Administrator?).`);
  if (remaining) parts.push(`${remaining} masih tampil sebagai "Menghapus"; Windows menyelesaikannya sebentar lagi.`);
  return parts.join(" ");
}

/** PowerShell writes errors as CLIXML when its output is captured; keep the readable first line. */
export function cleanPowerShellError(text) {
  const raw = String(text || "").trim();
  if (!raw.startsWith("#< CLIXML")) return raw.split(/\r?\n/)[0];
  const parts = [...raw.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => m[1].replace(/_x000D__x000A_/g, " "));
  return parts.join("").split(/\s+At line:/)[0].replace(/\s+/g, " ").trim() || "PowerShell gagal.";
}

// ── One print from Admin → Riwayat Cetak ────────────────────────────────────
// A print is "submitted" once the spooler (Windows, CUPS, or the print hub's) has it. While it is
// still in that queue it can be cancelled; once it has left the queue it is on paper (or was
// removed by hand) and nothing can take it back.

/** Older prints are never matched against the queue: spooler ids can be reused after a restart. */
export const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;

/** lp's request id "EPSON_L8050_Series-12" → { printerName: "EPSON_L8050_Series", jobIds: [12] }. */
export function cupsJobRef(requestId) {
  const match = /^(.+)-(\d+)$/.exec(String(requestId || "").trim());
  return match ? { printerName: match[1], jobIds: [Number(match[2])] } : null;
}

const sameName = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const docMatches = (job, documentName) =>
  !documentName || job.DocumentName === undefined || String(job.DocumentName).toLowerCase().includes(String(documentName).toLowerCase());

/**
 * Windows: ids of the spooler jobs SumatraPDF just made for this file (its document name contains
 * the file name), skipping ids another history entry already owns (a reprint of the same file).
 */
export function windowsJobIdsFor(jobs, { printerName, documentName }, claimedIds = []) {
  return (jobs || [])
    .filter((j) => sameName(j.PrinterName, printerName) && Number.isInteger(j.Id) && !claimedIds.includes(j.Id))
    .filter((j) => j.DocumentName !== undefined && docMatches(j, documentName))
    .map((j) => j.Id)
    .sort((a, b) => a - b);
}

// Windows JOB_STATUS_PRINTING; Get-PrintJob may serialize the flags as a number or as text.
const JOB_PRINTING = 0x10;
function jobIsPrinting(job, printer, lowestId) {
  const s = job.JobStatus;
  if (typeof s === "number") return (s & JOB_PRINTING) !== 0 || Number(job.PagesPrinted) > 0;
  if (typeof s === "string") return /printing/i.test(s) || Number(job.PagesPrinted) > 0;
  // CUPS lists no per-job state: the oldest job of a printer that is printing is the one on paper.
  return !!printer.isPrinting && Number(job.Id) === lowestId;
}

/**
 * Where one recorded print stands now, from a printer list (shape of /api/printer-status).
 *   queued   still waiting in the queue: cancelling stops it before any paper moves
 *   printing the printer is working on it: the sheet already pulled in may still come out
 *   done     no longer in the queue (printed, or removed by hand): cannot be cancelled
 *   unknown  not tracked (printed before this feature) or the queue could not be read
 *   null     not a print that went to a printer (failed, skipped, cancelled)
 * jobIds: the entry's jobs still in the queue.
 */
export function printQueueState(entry, printers, { now = Date.now() } = {}) {
  if (entry?.status !== "submitted") return { state: null, jobIds: [] };
  const job = entry.job;
  if (!job) return { state: "unknown", jobIds: [] };
  if (now - Date.parse(entry.at) > CANCEL_WINDOW_MS) return { state: "done", jobIds: [] };
  if (!Array.isArray(job.jobIds)) return { state: "unknown", jobIds: [] }; // Windows id still being looked up
  if (!job.jobIds.length) return { state: "done", jobIds: [] };
  if (!Array.isArray(printers)) return { state: "unknown", jobIds: [] };
  const printer = printers.find((p) => sameName(p.name, job.printerName));
  if (!printer) return { state: "unknown", jobIds: [] };
  const queue = printer.jobs || [];
  const mine = queue.filter((j) => job.jobIds.includes(Number(j.Id)) && docMatches(j, job.documentName));
  if (!mine.length) return { state: "done", jobIds: [] };
  const lowestId = Math.min(...queue.map((j) => Number(j.Id)));
  const printing = mine.some((j) => jobIsPrinting(j, printer, lowestId));
  return { state: printing ? "printing" : "queued", jobIds: mine.map((j) => Number(j.Id)) };
}

/**
 * The recorded prints a cancel request takes out of the queue before any paper moved: their sheets are
 * still in the tray. No jobIds: everything on that printer. Read before cancelling.
 */
export function unprintedEntries(entries, printers, { printerName, jobIds = [] }, options) {
  return entries.filter((e) => {
    if (e.job?.via !== "local" || e.paperReturned || !sameName(e.job.printerName, printerName)) return false;
    const now = printQueueState(e, printers, options);
    return now.state === "queued" && now.jobIds.length === e.job.jobIds.length && (!jobIds.length || now.jobIds.every((id) => jobIds.includes(id)));
  });
}

/** Why a history entry cannot be cancelled at all, before looking at the queue (null: it may be). */
export function cancelBlocker(entry) {
  if (!entry) return "Riwayat cetak tidak ditemukan.";
  if (entry.status === "cancelled") return "Cetakan ini sudah dibatalkan.";
  if (entry.status !== "submitted") return "Hanya cetakan yang sudah terkirim ke printer yang bisa dibatalkan.";
  if (!entry.job) return "Cetakan ini dikirim sebelum fitur pembatalan ada, jadi antreannya tidak tercatat. Batalkan dari Admin → Printer.";
  return null;
}

/** What is recorded on the entry, and told to staff, after a successful cancel. */
export function cancelledRecord({ state, remaining = 0, now = new Date() }) {
  const notes = [];
  if (state === "printing") notes.push("Dibatalkan saat sedang dicetak: lembar yang sudah ditarik printer bisa tetap keluar.");
  else notes.push("Dihapus dari antrean sebelum dicetak.");
  if (remaining) notes.push("Antrean masih menampilkannya sebagai \"Menghapus\" sebentar lagi.");
  return { status: "cancelled", cancelledAt: now.toISOString(), cancelledWhile: state, cancelNote: notes.join(" ") };
}
