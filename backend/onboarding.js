// First-run help for the admin: the menu tour (shown once per installation) and the "Langkah awal"
// checklist on the Dashboard. State lives in the data folder (data/onboarding.json), not in the
// browser, so it is once per installation whether admin is opened in the app's Admin window or in
// a browser.
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./safety.js";

export function readOnboarding(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

/** Merge `patch` into the stored state. `true` stores the current time, `false` clears the field. */
export function updateOnboarding(file, patch, now = new Date()) {
  const next = { ...readOnboarding(file) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === true) next[key] = now.toISOString();
    else if (value === false || value === null) delete next[key];
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, next);
  return next;
}

/**
 * The setup steps a new studio goes through, each ticked from the real configuration.
 * @param {{
 *   licenseValid: boolean, defaultPin: boolean, brandingSaved: boolean, pricingSaved: boolean,
 *   printerReady: boolean, driveConnected: boolean, themeChosen: boolean,
 * }} s
 */
export function onboardingSteps(s) {
  return [
    { id: "license", label: "Aktifkan lisensi", hint: "Masukkan kode lisensi dari vendor supaya kiosk tidak terkunci.", path: "/admin/license", done: !!s.licenseValid },
    { id: "pin", label: "Ganti PIN admin bawaan", hint: "PIN bawaan 1234 mudah ditebak. Ganti dengan PIN yang hanya diketahui staf.", action: "change-pin", done: !s.defaultPin },
    { id: "branding", label: "Isi identitas studio", hint: "Nama, alamat, kontak, dan logo untuk struk dan layar kiosk.", path: "/admin/branding", done: !!s.brandingSaved },
    { id: "pricing", label: "Atur harga & paket", hint: "Harga sesi, paket, dan add-on yang dibayar customer.", path: "/admin/pricing", done: !!s.pricingSaved },
    { id: "printer", label: "Hubungkan printer", hint: "Pilih printer untuk setiap profil cetak (4R, strip, struk), atau sambungkan ke pusat print.", path: "/admin/printers", done: !!s.printerReady },
    { id: "drive", label: "Sambungkan Google Drive", hint: "Tempat softcopy foto customer diunggah dan dibagikan.", path: "/admin/message", done: !!s.driveConnected },
    { id: "theme", label: "Pilih tema kiosk", hint: "Tampilan dan teks layar yang dilihat customer.", path: "/admin/kiosk-theme", done: !!s.themeChosen },
  ];
}

/** What GET /api/onboarding returns. */
export function onboardingStatus(state, signals) {
  const steps = onboardingSteps(signals);
  const doneCount = steps.filter((st) => st.done).length;
  return {
    tourDone: Boolean(state.tourDoneAt),
    checklistDismissed: Boolean(state.checklistDismissedAt),
    steps,
    doneCount,
    total: steps.length,
    allDone: doneCount === steps.length,
  };
}
