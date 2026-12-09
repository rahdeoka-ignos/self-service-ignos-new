import { apiFetch as fetch } from "./api";
import { trackRawPhotos, trackPrintFile, sessionPrintQuery } from "./sessionTracker";
import { printPhotoUrl } from "./printPhotoUrl.js";
import type { CustomSlotDef } from "../types/template";

type Slots = { [key: number]: string };

type SlotTransform = {
  scale: number;
  x: number;
  y: number;
};

interface PrintOptions {
  layout?:
    | "1"
    | "2"
    | "4"
    | "6"
    | "8"
    | "newspaper"
    | "wannabeyours"
    | "300days"
    | "aboutu-v2"
    | "custom";
  background?: string;
  frameOverlay?: string;
  watermark?: string;
  preview?: boolean;
  transforms?: { [slotNumber: number]: SlotTransform };
  uiSlotW?: number;
  uiSlotH?: number;
  filter?: string;
  printLabel?: string;
  customSlots?: CustomSlotDef[];
  printProfile?: string;
  copies?: number;
}

export async function generatePrint(
  slots: Slots,
  options: PrintOptions = {},
): Promise<string | void> {
  const layout = options.layout || "4";
  const transforms = options.transforms || {};

  const WIDTH = 2400;
  const HEIGHT = 3600;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;

  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    });

  // Graceful loader — returns null instead of throwing (for optional assets)
  const tryLoadImage = (src: string): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
    });

  // BACKGROUND LAYER
  if (options.background) {
    const bg = await tryLoadImage(options.background);
    if (bg) ctx.drawImage(bg, 0, 0, WIDTH, HEIGHT);
  } else {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  const orderedSlots = Object.keys(slots)
    .map(Number)
    .sort((a, b) => a - b);

  const images = await Promise.all(
    orderedSlots.map((slot) => loadImage(printPhotoUrl(slots[slot]))),
  );

  // ─────────────────────────────────────────────
  // drawCover: mereplikasi SlotImage behavior
  //
  // SlotImage pakai:
  //   - object-cover  → foto fill slot, center secara default
  //   - transform-origin: center center
  //   - transform: translate(x, y) scale(scale)
  //
  // Maka di canvas:
  //   drawX = slotX + (slotW - scaledW) / 2 + transform.x * ratioX
  //   drawY = slotY + (slotH - scaledH) / 2 + transform.y * ratioY
  // ─────────────────────────────────────────────
  const drawCover = (
    img: HTMLImageElement,
    slotNumber: number,
    x: number,
    y: number,
    w: number,
    h: number,
    uiSlotW?: number,
    uiSlotH?: number,
  ) => {
    const transform = transforms[slotNumber] || { scale: 1, x: 0, y: 0 };

    const ratioX = uiSlotW ? w / uiSlotW : 1;
    const ratioY = uiSlotH ? h / uiSlotH : 1;

    const imgAspect = img.width / img.height;
    const frameAspect = w / h;

    // object-cover: sama persis dengan CSS object-cover
    let drawW: number, drawH: number;
    if (imgAspect > frameAspect) {
      // foto lebih lebar → fit height, crop kiri-kanan
      drawH = h;
      drawW = imgAspect * h;
    } else {
      // foto lebih tinggi → fit width, crop atas-bawah
      drawW = w;
      drawH = w / imgAspect;
    }

    const scaledW = drawW * transform.scale;
    const scaledH = drawH * transform.scale;

    // transform-origin: center center
    // posisi default (scale=1, x=0, y=0) = foto di-center dalam slot
    const drawX = x + (w - scaledW) / 2 + transform.x * ratioX;
    const drawY = y + (h - scaledH) / 2 + transform.y * ratioY;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.filter = options.filter || "none";
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.filter = "none";
    ctx.restore();
  };

  // ─────────────────────────────────────────────
  // PHOTO SLOT LAYER
  // Semua dimensi mengacu pada template canvas 1066x1600
  // yang di-scale ke canvas 2400x3600
  // ─────────────────────────────────────────────

  if (layout === "1") {
    const scaleX = WIDTH / 1066;
    const scaleY = HEIGHT / 1600;
    const slotW = 994 * scaleX;
    const slotH = 1320 * scaleY;
    const x = (WIDTH - slotW) / 2;
    const y = 41 * scaleY;

    drawCover(
      images[0],
      orderedSlots[0],
      x,
      y,
      slotW,
      slotH,
      options.uiSlotW,
      options.uiSlotH,
    );
  }

  if (layout === "2") {
    const scaleX = WIDTH / 1066;
    const scaleY = HEIGHT / 1600;
    const x0 = 36 * scaleX;
    const y0 = 41 * scaleY;
    const slotW = 994 * scaleX;
    const slotH = 652 * scaleY;
    const gapY = 26 * scaleY;

    orderedSlots.slice(0, 2).forEach((slotNumber, i) => {
      drawCover(
        images[i],
        slotNumber,
        x0,
        y0 + i * (slotH + gapY),
        slotW,
        slotH,
        options.uiSlotW,
        options.uiSlotH,
      );
    });
  }

  if (layout === "4") {
    const scaleX = WIDTH / 1066;
    const scaleY = HEIGHT / 1600;
    const x0 = 36 * scaleX;
    const y0 = 41 * scaleY;
    const slotW = 484 * scaleX;
    const slotH = 652 * scaleY;
    const gapX = 26 * scaleX;
    const gapY = 26 * scaleY;

    orderedSlots.slice(0, 4).forEach((slotNumber, i) => {
      const row = Math.floor((slotNumber - 1) / 2);
      const col = (slotNumber - 1) % 2;

      drawCover(
        images[i],
        slotNumber,
        x0 + col * (slotW + gapX),
        y0 + row * (slotH + gapY),
        slotW,
        slotH,
        options.uiSlotW,
        options.uiSlotH,
      );
    });
  }

  if (layout === "6") {
    // ─── Layout 6: 2 kolom × 3 baris ───────────────────────────────────
    // Koordinat diukur langsung dari background template (1333×2000)
    // lalu di-scale ke print canvas (2400×3600) dengan factor 1.8005 / 1.8
    //
    // x0=129.6, y0=315.0, slotW=939.8, slotH=743.4
    // x1=1334.1, gapY=149.4
    // ────────────────────────────────────────────────────────────────────

    const x0 = 129.6;
    const y0 = 315.0;
    const slotW = 939.8;
    const slotH = 743.4;
    const x1 = 1334.1; // kolom ke-2
    const gapY = 149.4;

    const colPositions = [x0, x1];

    orderedSlots.slice(0, 6).forEach((slotNumber, i) => {
      const row = Math.floor((slotNumber - 1) / 2); // 0, 1, 2
      const col = (slotNumber - 1) % 2; // 0, 1

      drawCover(
        images[i],
        slotNumber,
        colPositions[col],
        y0 + row * (slotH + gapY),
        slotW,
        slotH,
        options.uiSlotW,
        options.uiSlotH,
      );
    });
  }

  if (layout === "8") {
    const x0 = 61 * 2; // = 122
    const y0 = 274 * 2; // = 548
    const slotW = 479 * 2; // = 958
    const slotH = 339 * 2; // = 678
    const x1 = 661 * 2; // = 1322
    const gapY = 10 * 2; // = 20

    const colPositions = [x0, x1];

    orderedSlots.slice(0, 8).forEach((slotNumber, i) => {
      const row = Math.floor((slotNumber - 1) / 2); // 0,1,2,3
      const col = (slotNumber - 1) % 2; // 0,1

      drawCover(
        images[i],
        slotNumber,
        colPositions[col],
        y0 + row * (slotH + gapY),
        slotW,
        slotH,
        options.uiSlotW,
        options.uiSlotH,
      );
    });
  }

  if (layout === "newspaper") {
    const x = 82;
    const y = 874;
    const slotW = 2238;
    const slotH = 1136;

    drawCover(
      images[0],
      orderedSlots[0],
      x,
      y,
      slotW,
      slotH,
      options.uiSlotW,
      options.uiSlotH,
    );
  }

  if (layout === "wannabeyours") {
    const x = 426 * 2;
    const y = 425 * 2;
    const slotW = 754 * 2;
    const slotH = 760 * 2;

    drawCover(
      images[0],
      orderedSlots[0],
      x,
      y,
      slotW,
      slotH,
      options.uiSlotW,
      options.uiSlotH,
    );
  }

  if (layout === "300days") {
    const x = 20 * 2;
    const y = 684 * 2;
    const slotW = 1160 * 2;
    const slotH = 488 * 2;

    drawCover(
      images[0],
      orderedSlots[0],
      x,
      y,
      slotW,
      slotH,
      options.uiSlotW,
      options.uiSlotH,
    );
  }

  if (layout === "aboutu-v2") {
    const slots = [
      { x: 224 * 2, y: 370 * 2, slotNum: 0 },
      { x: 328 * 2, y: 939 * 2, slotNum: 1 },
    ];
    const slotW = 654.63 * 2;
    const slotH = 578.47 * 2;
    const angle = -10.39 * (Math.PI / 180);

    for (const slot of slots) {
      const img = images[slot.slotNum];
      if (!img) continue;

      const cx = slot.x + slotW / 2;
      const cy = slot.y + slotH / 2;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.translate(-cx, -cy);

      ctx.beginPath();
      ctx.rect(slot.x, slot.y, slotW, slotH);
      ctx.clip();

      const transform = transforms[slot.slotNum + 1] || {
        scale: 1,
        x: 0,
        y: 0,
      };
      const imgAspect = img.width / img.height;
      const frameAspect = slotW / slotH;

      let drawW: number, drawH: number;
      if (imgAspect > frameAspect) {
        drawH = slotH;
        drawW = imgAspect * slotH;
      } else {
        drawW = slotW;
        drawH = slotW / imgAspect;
      }

      const scaledW = drawW * transform.scale;
      const scaledH = drawH * transform.scale;
      const ratioX = options.uiSlotW ? slotW / options.uiSlotW : 1;
      const ratioY = options.uiSlotH ? slotH / options.uiSlotH : 1;
      const drawX = slot.x + (slotW - scaledW) / 2 + transform.x * ratioX;
      const drawY = slot.y + (slotH - scaledH) / 2 + transform.y * ratioY;

      ctx.filter = options.filter || "none";
      ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
      ctx.filter = "none";
      ctx.restore();
    }
  }

  if (layout === "custom" && options.customSlots && options.customSlots.length > 0) {
    // Helper: clip a rect with optional rounded corners (roundRect added in Chrome 99+)
    const clipSlot = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      if (r > 0 && "roundRect" in ctx) {
        (ctx as CanvasRenderingContext2D & { roundRect: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect(x, y, w, h, r);
      } else {
        ctx.rect(x, y, w, h);
      }
      ctx.clip();
    };

    for (const slotDef of options.customSlots) {
      const img = images[slotDef.slotNumber - 1];
      if (!img) continue;

      const br = slotDef.borderRadius ?? 0;

      if (slotDef.rotation !== 0 || br > 0) {
        const angle = slotDef.rotation * (Math.PI / 180);
        const cx = slotDef.x + slotDef.width / 2;
        const cy = slotDef.y + slotDef.height / 2;

        ctx.save();
        if (slotDef.rotation !== 0) {
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          ctx.translate(-cx, -cy);
        }
        clipSlot(slotDef.x, slotDef.y, slotDef.width, slotDef.height, br);

        const transform = transforms[slotDef.slotNumber] || { scale: 1, x: 0, y: 0 };
        const imgAspect = img.width / img.height;
        const frameAspect = slotDef.width / slotDef.height;
        let drawW: number, drawH: number;
        if (imgAspect > frameAspect) {
          drawH = slotDef.height;
          drawW = imgAspect * slotDef.height;
        } else {
          drawW = slotDef.width;
          drawH = slotDef.width / imgAspect;
        }
        const scaledW = drawW * transform.scale;
        const scaledH = drawH * transform.scale;
        const ratioX = options.uiSlotW ? slotDef.width / options.uiSlotW : 1;
        const ratioY = options.uiSlotH ? slotDef.height / options.uiSlotH : 1;
        const drawX = slotDef.x + (slotDef.width - scaledW) / 2 + transform.x * ratioX;
        const drawY = slotDef.y + (slotDef.height - scaledH) / 2 + transform.y * ratioY;
        ctx.filter = options.filter || "none";
        ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
        ctx.filter = "none";
        ctx.restore();
      } else {
        drawCover(
          img,
          slotDef.slotNumber,
          slotDef.x,
          slotDef.y,
          slotDef.width,
          slotDef.height,
          options.uiSlotW,
          options.uiSlotH,
        );
      }
    }
  }

  // FRAME OVERLAY LAYER
  if (options.frameOverlay) {
    const overlay = await tryLoadImage(options.frameOverlay);
    if (overlay) ctx.drawImage(overlay, 0, 0, WIDTH, HEIGHT);
  }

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

  // PREVIEW MODE
  if (options.preview) {
    return url;
  }

  const formData = new FormData();
  const filename = options.printLabel
    ? `${options.printLabel}-${Date.now()}.png`
    : `${options.printLabel}-${Date.now()}.png`;
  // console.log(filename);
  trackRawPhotos(Object.values(slots));
  trackPrintFile(filename);
  formData.append("file", blob, filename);

  const label = options.printLabel;
  const printProfile = options.printProfile || "4r";
  const copiesParam = options.copies && options.copies > 1 ? `&copies=${options.copies}` : "";
  await fetch(
    `http://localhost:5000/api/save-print?label=${label}&printProfile=${printProfile}${copiesParam}${sessionPrintQuery()}`,
    {
      method: "POST",
      body: formData,
    },
  );
}
