// Admin-only printer warnings derived from /api/printer-status. Unlike `alert` (shown to customers
// on the kiosk and sent to the owner), these only appear in the admin bar, so they can also cover
// an idle printer that is switched off: the next print would fail, and staff should know first.

/**
 * @param {{ alert?: {printerName?: string} | null, printers?: Array<{name: string, isOffline?: boolean, statusCode?: string, profiles?: Array<{label: string}>}>, error?: string, supplies?: {paper?: Array<{label: string, printerName: string}>} }} status
 * @returns {{ message: string, level: "empty" | "low" }[]}
 */
// Does a profile's printer name point at this printer? Windows needs the exact name. CUPS (macOS)
// printers carry a description, and printing there also accepts the display name and the
// underscored form ("EPSON L8050 Series" → queue EPSON_L8050_Series), like resolveQueueName().
function profileMatches(printer, profileName) {
  const want = String(profileName || "").trim().toLowerCase();
  const name = String(printer.name || "").toLowerCase();
  if (!want || name === want) return !!want;
  if (printer.description === undefined) return false; // Windows
  return String(printer.description || "").toLowerCase() === want || name === want.replace(/\s+/g, "_");
}

export function printerWarnings(status) {
  if (!status || typeof status !== "object") return [];
  const warnings = [];
  const printers = Array.isArray(status.printers) ? status.printers : [];
  const alerted = status.alert?.printerName || null;

  for (const p of printers) {
    const labels = (p.profiles || []).map((pr) => pr.label).filter(Boolean);
    if (!labels.length || p.name === alerted) continue; // not used by the kiosk, or already the main alert
    if (p.isOffline || p.statusCode === "offline") {
      warnings.push({
        level: "empty",
        message: `Printer "${p.name}" (${labels.join(", ")}) offline. Nyalakan printer atau periksa kabel USB sebelum ada yang mencetak.`,
      });
    }
  }

  // Profiles whose printer is not on this computer at all (renamed, removed, or a profile from
  // another computer). Only checkable when the printer list was read successfully.
  if (printers.length && !status.error) {
    const missing = new Map();
    for (const prof of status.supplies?.paper || []) {
      const name = prof.printerName || "";
      if (!name || printers.some((p) => profileMatches(p, name))) continue;
      missing.set(name, [...(missing.get(name) || []), prof.label]);
    }
    for (const [name, labels] of missing) {
      warnings.push({
        level: "empty",
        message: `Printer "${name}" untuk profil ${labels.join(", ")} tidak ditemukan di komputer ini. Periksa nama printer di Printer & Kertas.`,
      });
    }
  }

  if (status.error && !printers.length) {
    warnings.push({ level: "empty", message: `Status printer tidak bisa dibaca: ${status.error}` });
  }
  return warnings;
}
