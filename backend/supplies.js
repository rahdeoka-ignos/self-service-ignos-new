// Paper and ink monitoring for the computer that drives the printers (the print hub,
// or a standalone kiosk).
//
// Paper: no consumer printer reports how many sheets are left, only "paper out".
// So stock is counted: staff enter the sheets loaded at refill (Admin → Printer),
// every successful print takes copies × 1 sheet off its profile, and a warning shows
// when it reaches the profile's low mark. Stored in data/paper-stock.json (per machine).
//
// Ink: on macOS, CUPS exposes the levels a driver reports (marker-levels) through
// IPP; read with `ipptool`. Windows has no standard interface, and ink-tank printers
// may report nothing at all — then the UI says so instead of guessing.
import { execFile } from "child_process";
import fs from "fs";
import { writeJsonAtomic } from "./safety.js";

const MAX_SHEETS = 5000;

export function createPaperStock({ file, now = () => new Date() }) {
  const read = () => {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return data && typeof data.stocks === "object" ? data.stocks : {};
    } catch {
      return {};
    }
  };
  const write = (stocks) => writeJsonAtomic(file, { version: 1, stocks });

  return {
    all: read,
    /** Refill or correct a profile's stock. lowAt: warn at or below this many sheets. */
    set(profileId, { sheets, lowAt }) {
      const s = Number(sheets);
      const low = Number(lowAt);
      if (!Number.isInteger(s) || s < 0 || s > MAX_SHEETS) throw new Error(`Jumlah kertas harus 0–${MAX_SHEETS} lembar.`);
      if (!Number.isInteger(low) || low < 0 || low > 500) throw new Error("Batas peringatan harus 0–500 lembar.");
      const stocks = read();
      stocks[profileId] = { sheets: s, lowAt: low, refilledSheets: s, refilledAt: now().toISOString() };
      write(stocks);
      return stocks[profileId];
    },
    remove(profileId) {
      const stocks = read();
      delete stocks[profileId];
      write(stocks);
    },
    /** Count sheets used by a print. Profiles without tracked stock are ignored. Never throws. */
    consume(profileId, sheets) {
      try {
        const stocks = read();
        const entry = stocks[profileId];
        if (!entry || !Number.isInteger(sheets) || sheets < 1) return null;
        entry.sheets = Math.max(0, entry.sheets - sheets);
        entry.lastPrintAt = now().toISOString();
        write(stocks);
        return entry;
      } catch (err) {
        console.error("[paper-stock] Gagal menghitung kertas:", err.message);
        return null;
      }
    },
    /**
     * Sheets of a print that was cancelled before it reached the paper. Not when the stock was counted
     * again after that print (`since`): then they are already in the new number. Never throws.
     */
    giveBack(profileId, sheets, since) {
      try {
        const stocks = read();
        const entry = stocks[profileId];
        if (!entry || !Number.isInteger(sheets) || sheets < 1 || !(Date.parse(since) >= Date.parse(entry.refilledAt))) return null;
        entry.sheets = Math.min(entry.refilledSheets ?? MAX_SHEETS, entry.sheets + sheets);
        write(stocks);
        return entry;
      } catch (err) {
        console.error("[paper-stock] Gagal mengembalikan hitungan kertas:", err.message);
        return null;
      }
    },
  };
}

/** Low/empty paper warnings for the admin (never for customers). */
export function paperWarnings(stocks, profiles) {
  const out = [];
  for (const profile of profiles) {
    const s = stocks[profile.id];
    if (!s || s.sheets > s.lowAt) continue;
    out.push({
      kind: "paper",
      level: s.sheets === 0 ? "empty" : "low",
      profileId: profile.id,
      label: profile.label,
      printerName: profile.printerName,
      sheets: s.sheets,
      message: s.sheets === 0
        ? `Kertas ${profile.label} diperkirakan habis. Isi ulang lalu catat jumlahnya di Admin → Printer.`
        : `Kertas ${profile.label} tinggal ±${s.sheets} lembar.`,
    });
  }
  return out;
}

/**
 * Parse `ipptool -v … get-printer-attributes.test` output into ink markers.
 * marker-levels: 0–100 %, or -1/-2 unknown, -3 "some remaining" (no exact level).
 */
export function parseIppMarkers(text) {
  const attr = (name) => {
    const m = new RegExp(`^\\s*${name} \\([^)]*\\) = (.*)$`, "m").exec(String(text));
    return m ? m[1].split(",").map((v) => v.trim()) : [];
  };
  const names = attr("marker-names");
  const levels = attr("marker-levels").map(Number);
  const colors = attr("marker-colors");
  const lows = attr("marker-low-levels").map(Number);
  const types = attr("marker-types");
  return names.map((name, i) => {
    const raw = levels[i];
    return {
      name,
      type: types[i] || null,
      color: /^#[0-9a-f]{6}/i.test(colors[i] || "") ? colors[i].slice(0, 7) : null,
      level: Number.isFinite(raw) && raw >= 0 ? Math.min(100, raw) : null,
      someRemaining: raw === -3,
      lowLevel: Number.isFinite(lows[i]) && lows[i] >= 0 ? lows[i] : null,
    };
  }).filter((m) => !m.type || /ink|toner/i.test(m.type));
}

/** Ink warnings for markers at or below their low level (default 15 %). */
export function inkWarnings(printerName, markers) {
  return markers
    .filter((m) => m.level !== null && m.level <= (m.lowLevel ?? 15))
    .map((m) => ({
      kind: "ink",
      level: m.level <= 2 ? "empty" : "low",
      printerName,
      label: m.name,
      percent: m.level,
      message: `Tinta ${m.name} di ${printerName} tinggal ${m.level}%.`,
    }));
}

/** macOS/Linux: ink markers of a CUPS queue, or null when unavailable. */
export function readInkMarkers(queueName, { run = execFile, timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    run(
      "ipptool",
      ["-T", "4", "-v", `ipp://localhost/printers/${encodeURIComponent(queueName)}`, "get-printer-attributes.test"],
      { timeout, env: { ...process.env, LANG: "C", LC_ALL: "C" } },
      (err, stdout) => {
        if (err && !stdout) return resolve(null);
        const markers = parseIppMarkers(stdout);
        resolve(markers.length ? markers : null);
      },
    );
  });
}
