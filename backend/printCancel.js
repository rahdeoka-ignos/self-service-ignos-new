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
