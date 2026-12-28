import { sizeLabel } from "./pasfotoSheet.js";
// Finishing a kiosk session: print the receipt (struk) once, then hand the session to the server,
// which moves the photos into the upload queue and creates the Google Drive folder. Used by the
// "Kirim Softcopy" step (it needs the Drive link before sending) and by the Complete page (when
// that step is off). Both steps are safe to repeat: the receipt prints once per session and the
// server answers a repeated upload with the session it already has.
import { apiFetch as fetch } from "./api";
import { findService } from "./sessionRates";
import type { ServicePricing } from "../types/pricing";
import type { WebBooking } from "../types/booking";
import {
  getSessionRawPhotos,
  getSessionId,
  getSessionService,
  getSessionPrintFiles,
  getSessionCustomer,
  sessionPrintQuery,
  trackPrintFile,
  DRIVE_LINK_KEY,
  RECEIPT_DONE_KEY,
} from "./sessionTracker";

export type MiscAddon = { name: string; qty: number; price?: number; productId?: string; kind?: string; photoUrl?: string; photoThumb?: string };

export interface SessionSummary {
  sessionId: string;
  serviceId: string;
  /** Service of the booking web (Polkadot, Pas Foto, …); undefined for Photo Box and Photo Studio. */
  serviceName?: string;
  /** Pas Foto: sheets printed, and the ones above the package. Softcopy is part of the package. */
  pasfoto?: { sheets: number; extraSheets: number; extraTotal: number; prints: { label: string; amount: string }[] };
  studioName: string;
  customerName: string;
  instagramUsernames: string[];
  makeStory: boolean;
  peopleCount: number;
  /** Dari shortcut Add-ons di Home: tanpa sesi foto, harga sesi tidak ditagih. */
  addonsOnly: boolean;
  /** Tambahan customer: the finished session this one belongs to. */
  extraOf?: { id: string; time: string };
  coupleMode: boolean;
  joinedBonus: boolean;
  totalPrint: number;
  regularPrint: number;
  bonusPrint: number;
  templates: { layout: string }[];
  a4Count: number;
  miscAddons: MiscAddon[];
  extraCharge: number;
  softcopyPriceLabel: string;
  /** Booking of the booking web this session belongs to; its paid receipt replaces the struk of this step. */
  booking?: WebBooking;
  /** Masked WhatsApp number the softcopy goes to, when the customer gave one. */
  phoneMasked?: string;
}

export interface DriveResult {
  folderName: string;
  webViewLink: string;
}

export const LAYOUT_LABELS: Record<string, string> = {
  "1": "1 Slot",
  "2": "2 Slot",
  "4": "4 Slot",
  "6": "6 Slot",
  "8": "8 Slot",
  newspaper: "Newspaper",
  wannabeyours: "Wanna Be Yours",
  "300days": "300 Days",
};

/** 081234567890 / 6281234567890 → 0812****7890 (same rule as the server's maskPhone). */
export function maskPhone(phone: string): string {
  const local = String(phone || "").replace(/\D/g, "").replace(/^62/, "0");
  if (local.length < 8) return local;
  return `${local.slice(0, 4)}${"*".repeat(local.length - 8)}${local.slice(-4)}`;
}

/** Everything the receipt and the upload need, from the route state the kiosk steps pass along. */
export function buildSessionSummary(state: any, { studioName, softcopyCharge, services }: { studioName: string; softcopyCharge: number; services?: ServicePricing[] }): SessionSummary {
  const s = state || {};
  const addonsOnly = s.addonsOnly === true;
  const serviceId: string = getSessionService() ?? s.serviceId ?? "photo-box";
  const service = addonsOnly ? undefined : findService(services, serviceId);
  const booking = addonsOnly ? undefined : getSessionCustomer().booking;
  const sheets = Number(s.pasfotoSheets) || 0;
  const extraSheets = Math.max(0, sheets - (booking?.sheets ?? service?.sheets ?? 0));
  const pasfoto = service?.kind === "pasfoto" ? { sheets, extraSheets, extraTotal: extraSheets * (booking?.sheetPrice || service.sheetPrice || 0),
    prints: Object.entries((s.pasfotoPrints ?? {}) as Record<string, number>).map(([size, count]) => ({ label: sizeLabel(size), amount: `${count} ${service.sheets ? "foto" : "file"}` })) } : undefined;
  // Sesi hanya add-on tidak menawarkan Story/softcopy: tidak ada biaya softcopy.
  const makeStory: boolean = addonsOnly ? false : s.makeStory ?? false;
  const instagramUsernames: string[] = s.instagramUsernames ?? [];
  const peopleCount: number = addonsOnly ? 0 : s.peopleCount ?? 1;
  const joinedBonus: boolean = addonsOnly ? false : s.joinedBonus ?? false;
  const totalPrint: number = pasfoto ? sheets : addonsOnly ? 0 : s.totalPrint ?? (joinedBonus ? peopleCount * 2 : peopleCount);
  const keychainOrder: { id: string; name: string; qty: number; price: number }[] = s.orders ?? [];
  const extraCharge = addonsOnly ? 0 : s.extraCharge ?? (makeStory ? 0 : softcopyCharge);
  return {
    sessionId: getSessionId(),
    serviceId,
    serviceName: service?.name,
    pasfoto,
    studioName,
    // The name the staff typed at import (folder names, receipt). Never the Instagram username: that
    // stays only in instagramUsernames, for the Story. Free event mode may still name the studio.
    customerName: (getSessionCustomer().name || s.customerName || "").replace(/^@+/, "").trim(),
    instagramUsernames,
    makeStory,
    peopleCount,
    addonsOnly,
    extraOf: addonsOnly ? getSessionCustomer().extraOf : undefined,
    coupleMode: addonsOnly ? false : s.coupleMode ?? false,
    joinedBonus,
    totalPrint,
    regularPrint: pasfoto ? sheets : peopleCount,
    bonusPrint: joinedBonus ? totalPrint - peopleCount : 0,
    templates: s.templates ?? [],
    a4Count: s.a4Count ?? 0,
    miscAddons: [
      ...keychainOrder.map((o) => ({ name: o.name, qty: o.qty, price: o.price, productId: o.id, kind: "keychain" })),
      ...(s.miscAddons ?? []),
    ],
    extraCharge,
    // Shown to the customer and on the PDF receipt: the softcopy price set in admin (Harga & Paket),
    // or the amount actually charged in the earlier step.
    softcopyPriceLabel: "+Rp " + Number(s.extraCharge || softcopyCharge).toLocaleString("id-ID"),
    booking,
    phoneMasked: s.customerPhone ? maskPhone(s.customerPhone) : undefined,
  };
}

/** PDF receipt sent to the receipt printer (and later uploaded with the session). Once per session. */
export async function saveSessionReceipt(sum: SessionSummary): Promise<void> {
  if (sum.booking || sessionStorage.getItem(RECEIPT_DONE_KEY) || sessionStorage.getItem(DRIVE_LINK_KEY)) return;
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const W = 210; // A4 width mm
  const margin = 20;
  const contentW = W - margin * 2;
  let y = 20;

  const addText = (
    text: string,
    x: number,
    yPos: number,
    opts: { fontSize?: number; fontStyle?: "normal" | "bold"; color?: [number, number, number]; align?: "left" | "center" | "right" } = {},
  ) => {
    const { fontSize = 11, fontStyle = "normal", color = [30, 30, 30], align = "left" } = opts;
    pdf.setFontSize(fontSize);
    pdf.setFont("helvetica", fontStyle);
    pdf.setTextColor(...color);
    pdf.text(text, x, yPos, { align });
  };

  // ── HEADER ──
  pdf.setFillColor(0, 0, 0);
  pdf.roundedRect(margin, y, contentW, 28, 4, 4, "F");
  addText(sum.studioName, W / 2, y + 10, { fontSize: 18, fontStyle: "bold", color: [255, 255, 255], align: "center" });
  addText("SESSION SUMMARY", W / 2, y + 20, { fontSize: 9, color: [180, 180, 180], align: "center" });
  y += 36;

  const drawDivider = () => {
    pdf.setDrawColor(210, 210, 210);
    pdf.setLineDashPattern([2, 2], 0);
    pdf.line(margin, y, W - margin, y);
    pdf.setLineDashPattern([], 0);
    y += 6;
  };
  const drawSectionHeader = (label: string) => {
    addText(label.toUpperCase(), margin, y, { fontSize: 8, color: [150, 150, 150], fontStyle: "bold" });
    y += 6;
  };
  const drawRow = (label: string, value: string, highlight = false) => {
    if (highlight) {
      pdf.setFillColor(0, 0, 0);
      pdf.rect(margin, y - 5, contentW, 10, "F");
      addText(label, margin + 3, y + 1, { fontSize: 11, fontStyle: "bold", color: [255, 255, 255] });
      addText(value, W - margin - 3, y + 1, { fontSize: 11, fontStyle: "bold", color: [255, 204, 0], align: "right" });
    } else {
      addText(label, margin, y + 1, { fontSize: 11, fontStyle: "bold", color: [60, 60, 60] });
      addText(value, W - margin, y + 1, { fontSize: 11, fontStyle: "bold", align: "right" });
    }
    y += 10;
  };

  // ── SESI ──
  drawSectionHeader("Sesi");
  if (sum.addonsOnly) {
    // Shortcut Add-ons di Home: tidak ada sesi foto, template, atau print reguler.
    drawRow("Jenis", sum.extraOf ? `Tambahan sesi ${sum.extraOf.time}` : "Hanya Add-on");
    if (sum.extraOf && sum.customerName) drawRow("Nama Customer", sum.customerName);
    y += 2;
  } else {
    if (sum.serviceName) drawRow("Layanan", sum.serviceName);
    if (sum.pasfoto) {
      // Pas Foto: one person, no template or bonus.
      for (const p of sum.pasfoto.prints) drawRow(`Pas foto ${p.label}`, p.amount);
      if (sum.pasfoto.sheets > 0) drawRow("Kertas 4R", `${sum.pasfoto.sheets} lembar`);
      if (sum.pasfoto.extraSheets > 0) drawRow(`Tambahan ${sum.pasfoto.extraSheets} lembar`, `+Rp ${sum.pasfoto.extraTotal.toLocaleString("id-ID")}`);
      y += 2;
    } else {
    drawRow(sum.coupleMode ? "Couple Mode" : "Regular", sum.coupleMode ? "1 pasang" : `${sum.peopleCount} orang`);
    y += 2;
    drawDivider();

    // ── TEMPLATE ──
    drawSectionHeader("Template");
    if (sum.templates.length > 0) {
      sum.templates.forEach((tpl, i) => drawRow(`Template ${i + 1}`, LAYOUT_LABELS[tpl.layout] ?? tpl.layout));
    } else {
      drawRow("Template", "-");
    }
    y += 2;
    drawDivider();

    // ── PRINT ──
    drawSectionHeader("Print");
    drawRow(sum.coupleMode ? `Print reguler (${sum.peopleCount} orang)` : "Print reguler", `${sum.regularPrint}x`);
    if (sum.joinedBonus) drawRow("Bonus print", `+${sum.bonusPrint}x`);
    y += 1;
    drawRow("Total print", `${sum.totalPrint} lembar`, true);
    y += 2;
    }
  }

  // ── CETAK A4 ──
  if (sum.a4Count > 0) {
    drawDivider();
    drawSectionHeader("Cetak A4");
    drawRow("Cetak Foto A4", `${sum.a4Count} lembar`);
    y += 2;
  }

  // ── ADDON LAINNYA ──
  if (sum.miscAddons.length > 0) {
    drawDivider();
    drawSectionHeader("Addon Lainnya");
    const loadImage = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = src;
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
      });
    for (const addon of sum.miscAddons) {
      drawRow(addon.name, `${addon.qty}x`);
      if (addon.photoUrl) {
        try {
          const img = await loadImage(addon.photoUrl);
          pdf.addImage(img, "PNG", W - margin - 16, y - 9, 16, 24);
          y += 16;
        } catch (err) {
          console.error("Failed to add image to PDF:", err);
        }
      }
    }
    y += 2;
  }

  // Sesi hanya add-on: tanpa bonus dan tanpa Story/softcopy.
  if (!sum.addonsOnly) {
  drawDivider();

  if (sum.pasfoto) {
    drawSectionHeader("Softcopy");
    drawRow("Softcopy", "Termasuk paket");
    if (sum.customerName) drawRow("Nama Customer", sum.customerName);
  } else {
  // ── BONUS ──
  drawSectionHeader("Bonus");
  drawRow("Program bonus", sum.joinedBonus ? "✓ Ikut" : "✗ Tidak");
  y += 2;
  drawDivider();

  // ── ADD-ONS ──
  drawSectionHeader("Instagram Story");
  drawRow("Instagram Story", sum.makeStory ? "✓ Ya (Gratis)" : `✗ Bayar (${sum.softcopyPriceLabel})`);
  if (sum.makeStory && sum.instagramUsernames.length > 0) {
    sum.instagramUsernames.forEach((username, i) => {
      addText(`  ${i + 1}. @${username}`, margin, y + 1, { fontSize: 10, color: [80, 80, 80] });
      y += 8;
    });
  } else if (!sum.makeStory && sum.customerName) {
    drawRow("Nama Customer", sum.customerName);
  }
  }
  if (sum.phoneMasked) drawRow("Softcopy ke WhatsApp", sum.phoneMasked);
  y += 2;
  }
  drawDivider();

  const now = new Date();
  const timeStr = `${now.getDate().toString().padStart(2, "0")}-${(now.getMonth() + 1).toString().padStart(2, "0")}-${now.getFullYear()} ${now.getHours().toString().padStart(2, "0")}.${now.getMinutes().toString().padStart(2, "0")}`;
  const filename = sum.customerName ? `struk-tambahan-${sum.customerName}.pdf` : `struk-tambahan-sesi ${timeStr}.pdf`;

  // ── FOOTER ──
  y += 4;
  pdf.setFillColor(0, 0, 0);
  pdf.roundedRect(margin, y, contentW, 18, 4, 4, "F");
  addText(`Terima kasih sudah datang ke ${sum.studioName}`, W / 2, y + 7, { fontSize: 10, fontStyle: "bold", color: [255, 255, 255], align: "center" });
  addText("jangan lupa datang kembali ya!", W / 2, y + 14, { fontSize: 9, color: [180, 180, 180], align: "center" });

  const formData = new FormData();
  formData.append("file", pdf.output("blob"), filename);
  trackPrintFile(filename);
  await fetch(`http://localhost:5000/api/save-print?label=struk&printProfile=struk${sessionPrintQuery()}`, { method: "POST", body: formData });
  sessionStorage.setItem(RECEIPT_DONE_KEY, "1");
}

export function cachedDriveResult(): DriveResult | null {
  try {
    const cached = sessionStorage.getItem(DRIVE_LINK_KEY);
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

/**
 * Hands the session to the server. Returns the Drive folder; webViewLink is "" when Google Drive
 * is offline and the photos wait in the local upload queue.
 */
export async function uploadSessionToDrive(sum: SessionSummary): Promise<DriveResult> {
  const cached = cachedDriveResult();
  if (cached) return cached;

  // Ambil SEMUA foto dari galeri jepretan studio sesi ini
  // (tambahan customer: galerinya pinjaman dari sesi pertama, yang sudah punya foto-foto itu).
  let allGalleryPhotos: string[] = [];
  try {
    const cachedGallery = sum.extraOf ? null : sessionStorage.getItem("gallery");
    if (cachedGallery) allGalleryPhotos = JSON.parse(cachedGallery).map((item: any) => item.full);
  } catch {}
  const rawPhotos = sum.extraOf ? [] : Array.from(new Set([...allGalleryPhotos, ...getSessionRawPhotos()]));

  const res = await fetch("http://localhost:5000/api/upload-session-gdrive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: sum.sessionId,
      serviceId: sum.serviceId,
      ...(sum.pasfoto ? { pasfotoSheets: sum.pasfoto.sheets } : {}),
      ...(sum.booking ? { bookingId: sum.booking.id } : {}),
      customerName: sum.customerName,
      sessionStartedAt: getSessionCustomer().startedAt,
      rawPhotos,
      printFiles: getSessionPrintFiles(),
      peopleCount: sum.peopleCount,
      ...(sum.addonsOnly ? { addonsOnly: true } : {}),
      ...(sum.extraOf ? { extraOf: sum.extraOf.id } : {}),
      coupleMode: sum.coupleMode,
      joinedBonus: sum.joinedBonus,
      makeStory: sum.makeStory,
      instagramUsernames: sum.makeStory ? sum.instagramUsernames : [],
      extraCharge: sum.extraCharge,
      totalPrint: sum.totalPrint,
      regularPrint: sum.regularPrint,
      bonusPrint: sum.bonusPrint,
      a4Count: sum.a4Count,
      miscAddons: sum.miscAddons,
    }),
  });
  if (!res.ok) {
    const problem = await res.json().catch(() => ({}));
    throw new Error(problem.error || `Server returned status ${res.status}`);
  }
  const data = await res.json();
  const result = { folderName: data.folderName || "", webViewLink: data.webViewLink || "" };
  // Only a real link is cached: an offline session is asked again (the server answers from its record).
  if (data.success && result.webViewLink) sessionStorage.setItem(DRIVE_LINK_KEY, JSON.stringify(result));
  return result;
}

export interface FinishResult {
  drive: DriveResult;
  /** The receipt did not reach the printer; the session itself was saved. */
  receiptError: string | null;
}

let finishing: Promise<FinishResult> | null = null;
let finishingId = "";

/** Receipt, then upload. Throws only when the session could not be saved. Concurrent callers share one run. */
export function finishSession(sum: SessionSummary): Promise<FinishResult> {
  if (finishing && finishingId === sum.sessionId) return finishing;
  finishingId = sum.sessionId;
  finishing = (async () => {
    // A receipt that fails to print must not stop the photos from being saved.
    let receiptError: string | null = null;
    try {
      await saveSessionReceipt(sum);
    } catch (err) {
      console.error("Failed to generate/upload receipt PDF:", err);
      receiptError = err instanceof Error ? err.message : "Struk gagal dikirim. Hubungi staf.";
    }
    return { drive: await uploadSessionToDrive(sum), receiptError };
  })().finally(() => { finishing = null; });
  return finishing;
}

/** Where the kiosk goes after the Story / softcopy choice: the WhatsApp step when it is on. */
export async function nextAfterSoftcopyChoice(): Promise<"/softcopy-send" | "/complete"> {
  try {
    const res = await fetch("http://localhost:5000/api/softcopy-flow");
    const flow = await res.json();
    return flow?.askPhone === "optional" || flow?.askPhone === "required" ? "/softcopy-send" : "/complete";
  } catch {
    return "/complete";
  }
}
