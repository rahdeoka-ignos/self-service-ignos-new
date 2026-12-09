import { apiFetch as fetch } from "./api";
import { printPhotoUrl } from "./printPhotoUrl.js";
import { studioNameOr } from "./studioIdentity";
import { sessionPrintQuery } from "./sessionTracker";
type SlotTransform = {
  scale: number;
  x: number;
  y: number;
};

interface PrintKeychainOptions {
  preview?: boolean;
  transform?: SlotTransform;
  uiSlotW?: number;
  uiSlotH?: number;
  keychainType?: string;
  /** Studio name on the kotak plastik strip (white-label). */
  label?: string;
}

const LOVE_METAL_W = 827; // 3.5cm × 236dpi
const LOVE_METAL_H = 756; // 3.2cm × 236dpi

const OVAL_METAL_W = 599; // 2.54cm × 236dpi
const OVAL_METAL_H = 920; // 3.9cm × 236dpi

const KOTAK_METAL_W = 661; // 2.8cm × 236dpi
const KOTAK_METAL_H = 709; // 3.0cm × 236dpi

// ─────────────────────────────────────────
// Kotak Plastik (bolak-balik): one piece 2.60cm × 4.25cm @ 600 DPI, the size the studio's Word
// template prints. Each keychain is a pair: the same piece twice (front and back), touching.
// Per order, all pairs go on 4R sheets (10.16 × 15.24cm), max 5 pairs per sheet, laid sideways.
// ─────────────────────────────────────────
const DPI = 600;
const cm = (v: number) => Math.round((v / 2.54) * DPI);
const KOTAK_PLASTIK_W = cm(2.6); // 614
const KOTAK_PLASTIK_H = cm(4.25); // 1004
export const KOTAK_PLASTIK_PAIRS_PER_SHEET = 5;
const SHEET_4R_W = 2400; // 10.16cm @ 600 DPI, same canvas as the 4R photo print
const SHEET_4R_H = 3600; // 15.24cm
const SHEET_ROW_GAP = cm(0.3); // room to cut between pairs

// ─────────────────────────────────────────
// Default keychain: square 1000x1000px
// ─────────────────────────────────────────
const DEFAULT_SIZE = 1000;

export async function generatePrintKeychain(
  photoUrl: string,
  options: PrintKeychainOptions = {},
): Promise<string | void> {
  const transform = options.transform || { scale: 1, x: 0, y: 0 };
  const keychainType = options.keychainType || "default";

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      img.onload = () => resolve(img);
      img.onerror = reject;
    });

  // ─────────────────────────────────────────
  // KOTAK PLASTIK layout
  // ─────────────────────────────────────────
  if (keychainType === "kotak-plastik") {
    const piece = await drawKotakPlastikPiece(photoUrl, transform, options.uiSlotW, options.uiSlotH, options.label);
    if (options.preview) return URL.createObjectURL(await canvasToPng(piece));
    // Printed on its own (one keychain): a 4R sheet with one pair.
    await printKotakPlastikSheets([{ photoUrl, transform }], { uiSlotW: options.uiSlotW, uiSlotH: options.uiSlotH });
    return;
  }

  if (keychainType === "kotak-metal") {
    const W = KOTAK_METAL_W;
    const H = KOTAK_METAL_H;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, W, H);

    const img = await loadImage(printPhotoUrl(photoUrl));
    const imgAspect = img.width / img.height;
    const frameAspect = W / H;

    let drawW: number, drawH: number;
    if (imgAspect > frameAspect) {
      drawH = H;
      drawW = imgAspect * H;
    } else {
      drawW = W;
      drawH = W / imgAspect;
    }

    const ratioX = options.uiSlotW ? W / options.uiSlotW : 1;
    const ratioY = options.uiSlotH ? H / options.uiSlotH : 1;

    const scaledW = drawW * transform.scale;
    const scaledH = drawH * transform.scale;

    const drawX = (W - scaledW) / 2 + transform.x * ratioX;
    const drawY = (H - scaledH) / 2 + transform.y * ratioY;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.restore();

    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => {
          if (!b) reject("Failed to generate image");
          else resolve(b);
        },
        "image/png",
        1,
      ),
    );

    const url = URL.createObjectURL(blob);
    if (options.preview) return url;

    const formData = new FormData();
    formData.append("file", blob, `keychain-kotak-metal-${Date.now()}.png`);
    await fetch(
      `http://localhost:5000/api/save-print?printProfile=keychain-kotak-metal${sessionPrintQuery()}`,
      {
        method: "POST",
        body: formData,
      },
    );
    return;
  }

  if (keychainType === "oval-metal") {
    const W = OVAL_METAL_W;
    const H = OVAL_METAL_H;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // Background putih
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, W, H);

    const img = await loadImage(printPhotoUrl(photoUrl));
    const imgAspect = img.width / img.height;
    const frameAspect = W / H;

    let drawW: number, drawH: number;
    if (imgAspect > frameAspect) {
      drawH = H;
      drawW = imgAspect * H;
    } else {
      drawW = W;
      drawH = W / imgAspect;
    }

    const ratioX = options.uiSlotW ? W / options.uiSlotW : 1;
    const ratioY = options.uiSlotH ? H / options.uiSlotH : 1;

    const scaledW = drawW * transform.scale;
    const scaledH = drawH * transform.scale;

    const drawX = (W - scaledW) / 2 + transform.x * ratioX;
    const drawY = (H - scaledH) / 2 + transform.y * ratioY;

    // ✅ Clip foto dengan corner radius 250px
    const radius = 250;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(radius, 0);
    ctx.lineTo(W - radius, 0);
    ctx.quadraticCurveTo(W, 0, W, radius);
    ctx.lineTo(W, H - radius);
    ctx.quadraticCurveTo(W, H, W - radius, H);
    ctx.lineTo(radius, H);
    ctx.quadraticCurveTo(0, H, 0, H - radius);
    ctx.lineTo(0, radius);
    ctx.quadraticCurveTo(0, 0, radius, 0);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.restore();
    const overlay = await loadImage("/addons/oval-metal/garis-oval-metal.png");
    ctx.drawImage(overlay, 0, 0, W, H);

    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => {
          if (!b) reject("Failed to generate image");
          else resolve(b);
        },
        "image/png",
        1,
      ),
    );

    const url = URL.createObjectURL(blob);
    if (options.preview) return url;

    const formData = new FormData();
    formData.append("file", blob, `keychain-oval-metal-${Date.now()}.png`);
    await fetch(
      `http://localhost:5000/api/save-print?printProfile=keychain-oval-metal${sessionPrintQuery()}`,
      {
        method: "POST",
        body: formData,
      },
    );
    return;
  }

  if (keychainType === "love-metal") {
    const W = LOVE_METAL_W;
    const H = LOVE_METAL_H;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, W, H);

    const img = await loadImage(printPhotoUrl(photoUrl));
    const imgAspect = img.width / img.height;
    const frameAspect = W / H;

    let drawW: number, drawH: number;
    if (imgAspect > frameAspect) {
      drawH = H;
      drawW = imgAspect * H;
    } else {
      drawW = W;
      drawH = W / imgAspect;
    }

    const ratioX = options.uiSlotW ? W / options.uiSlotW : 1;
    const ratioY = options.uiSlotH ? H / options.uiSlotH : 1;

    const scaledW = drawW * transform.scale;
    const scaledH = drawH * transform.scale;

    const drawX = (W - scaledW) / 2 + transform.x * ratioX;
    const drawY = (H - scaledH) / 2 + transform.y * ratioY;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.restore();

    // Overlay garis love-metal
    const overlay = await loadImage("/addons/love-metal/garis-love-metal.png");
    ctx.drawImage(overlay, 0, 0, W, H);

    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => {
          if (!b) reject("Failed to generate image");
          else resolve(b);
        },
        "image/png",
        1,
      ),
    );

    const url = URL.createObjectURL(blob);
    if (options.preview) return url;

    const formData = new FormData();
    formData.append("file", blob, `keychain-love-metal-${Date.now()}.png`);
    await fetch(
      `http://localhost:5000/api/save-print?printProfile=keychain-love-metal${sessionPrintQuery()}`,
      {
        method: "POST",
        body: formData,
      },
    );
    return;
  }

  // ─────────────────────────────────────────
  // DEFAULT layout (kotak-metal, oval-metal, love-metal)
  // Square 1000x1000px
  // ─────────────────────────────────────────
  const SIZE = DEFAULT_SIZE;

  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, SIZE, SIZE);

  const img = await loadImage(printPhotoUrl(photoUrl));
  const imgAspect = img.width / img.height;

  let drawW: number, drawH: number;
  if (imgAspect > 1) {
    drawH = SIZE;
    drawW = imgAspect * SIZE;
  } else {
    drawW = SIZE;
    drawH = SIZE / imgAspect;
  }

  const scaledW = drawW * transform.scale;
  const scaledH = drawH * transform.scale;

  const ratioX = options.uiSlotW ? SIZE / options.uiSlotW : 1;
  const ratioY = options.uiSlotH ? SIZE / options.uiSlotH : 1;

  const drawX = (SIZE - scaledW) / 2 + transform.x * ratioX;
  const drawY = (SIZE - scaledH) / 2 + transform.y * ratioY;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, SIZE, SIZE);
  ctx.clip();
  ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
  ctx.restore();

  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => {
        if (!b) reject("Failed to generate image");
        else resolve(b);
      },
      "image/png",
      1,
    ),
  );

  const url = URL.createObjectURL(blob);
  if (options.preview) return url;

  const formData = new FormData();
  formData.append("file", blob, `keychain-${keychainType}-${Date.now()}.png`);
  await fetch(
    `http://localhost:5000/api/save-print?printProfile=keychain-default${sessionPrintQuery()}`,
    {
      method: "POST",
      body: formData,
    },
  );
}

// ─────────────────────────────────────────
// Kotak Plastik helpers
// ─────────────────────────────────────────
const loadImageEl = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.src = src;
    img.onload = () => resolve(img);
    img.onerror = reject;
  });

const canvasToPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Gambar keychain gagal dibuat."))), "image/png", 1));

/** One keychain face: photo on top, studio name strip at the bottom, thin border. */
async function drawKotakPlastikPiece(photoUrl: string, transform: SlotTransform, uiSlotW?: number, uiSlotH?: number, label?: string): Promise<HTMLCanvasElement> {
  const W = KOTAK_PLASTIK_W;
  const H = KOTAK_PLASTIK_H;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, W, H);

  // Studio name strip: 8% of the height, like the kiosk preview.
  const textAreaH = Math.round(H * 0.08);
  const photoAreaH = H - textAreaH;
  const photoAreaW = W;

  const img = await loadImageEl(photoUrl);
  const imgAspect = img.width / img.height;
  const frameAspect = photoAreaW / photoAreaH;
  let drawW: number, drawH: number;
  if (imgAspect > frameAspect) {
    drawH = photoAreaH;
    drawW = imgAspect * photoAreaH;
  } else {
    drawW = photoAreaW;
    drawH = photoAreaW / imgAspect;
  }
  // The customer's zoom / position from the arrangement screen, scaled to print pixels.
  const ratioX = uiSlotW ? photoAreaW / uiSlotW : 1;
  const ratioY = uiSlotH ? photoAreaH / uiSlotH : 1;
  const scaledW = drawW * transform.scale;
  const scaledH = drawH * transform.scale;
  const drawX = (photoAreaW - scaledW) / 2 + transform.x * ratioX;
  const drawY = (photoAreaH - scaledH) / 2 + transform.y * ratioY;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, photoAreaW, photoAreaH);
  ctx.clip();
  ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
  ctx.restore();

  const line = Math.max(2, Math.round(DPI / 150)); // ~0.17mm
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = line;
  ctx.beginPath();
  ctx.moveTo(0, photoAreaH);
  ctx.lineTo(W, photoAreaH);
  ctx.stroke();
  ctx.strokeRect(line / 2, line / 2, W - line, H - line);

  ctx.fillStyle = "#000000";
  const text = studioNameOr(label).toUpperCase();
  let size = Math.round(textAreaH * 0.8);
  ctx.font = `900 ${size}px Arial, sans-serif`;
  const maxW = W - line * 8; // long studio names shrink to fit the strip
  const measured = ctx.measureText(text).width;
  if (measured > maxW) {
    size = Math.max(8, Math.floor((size * maxW) / measured));
    ctx.font = `900 ${size}px Arial, sans-serif`;
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, W / 2, photoAreaH + textAreaH / 2);
  return canvas;
}

/**
 * Where each pair goes on a 4R sheet: pieces laid sideways (4.25 × 2.60cm), the two faces of a
 * pair side by side and touching, one pair per row, 3mm between rows, centred on the sheet.
 */
export function kotakPlastikSheetLayout(pairs: number) {
  const pieceW = KOTAK_PLASTIK_H; // sideways
  const pieceH = KOTAK_PLASTIK_W;
  const rows = Math.min(pairs, KOTAK_PLASTIK_PAIRS_PER_SHEET);
  const fullH = KOTAK_PLASTIK_PAIRS_PER_SHEET * pieceH + (KOTAK_PLASTIK_PAIRS_PER_SHEET - 1) * SHEET_ROW_GAP;
  const x0 = Math.round((SHEET_4R_W - 2 * pieceW) / 2);
  const y0 = Math.round((SHEET_4R_H - fullH) / 2); // same place as on a full sheet, so cutting is always the same
  return Array.from({ length: rows }, (_, r) => ({
    front: { x: x0, y: y0 + r * (pieceH + SHEET_ROW_GAP) },
    back: { x: x0 + pieceW, y: y0 + r * (pieceH + SHEET_ROW_GAP) },
    w: pieceW,
    h: pieceH,
  }));
}

/**
 * Prints the kotak plastik keychains of one order: every keychain as a pair on 4R sheets, at most
 * 5 pairs per sheet (more keychains → more sheets). Printer profile: "Keychain Kotak Plastik".
 */
export async function printKotakPlastikSheets(
  items: { photoUrl: string; transform?: SlotTransform }[],
  { uiSlotW, uiSlotH, label }: { uiSlotW?: number; uiSlotH?: number; label?: string } = {},
): Promise<void> {
  const stamp = Date.now();
  let firstError: unknown = null; // every sheet is saved even when the printer refuses one
  for (let start = 0, sheet = 1; start < items.length; start += KOTAK_PLASTIK_PAIRS_PER_SHEET, sheet++) {
    const chunk = items.slice(start, start + KOTAK_PLASTIK_PAIRS_PER_SHEET);
    const canvas = document.createElement("canvas");
    canvas.width = SHEET_4R_W;
    canvas.height = SHEET_4R_H;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, SHEET_4R_W, SHEET_4R_H);
    const slots = kotakPlastikSheetLayout(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      const piece = await drawKotakPlastikPiece(chunk[i].photoUrl, chunk[i].transform || { scale: 1, x: 0, y: 0 }, uiSlotW, uiSlotH, label);
      for (const at of [slots[i].front, slots[i].back]) {
        // Sideways: the top of the photo points left.
        ctx.save();
        ctx.translate(at.x, at.y + slots[i].h);
        ctx.rotate(-Math.PI / 2);
        ctx.drawImage(piece, 0, 0);
        ctx.restore();
      }
    }
    const formData = new FormData();
    formData.append("file", await canvasToPng(canvas), `keychain-kotak-plastik-${stamp}-lembar${sheet}.png`);
    try {
      await fetch(`http://localhost:5000/api/save-print?printProfile=keychain-kotak-plastik&label=${encodeURIComponent(`keychain-kotak-plastik-${chunk.length}-pasang`)}${sessionPrintQuery()}`, {
        method: "POST",
        body: formData,
      });
    } catch (err) {
      firstError ??= err;
    }
  }
  if (firstError) throw firstError;
}
