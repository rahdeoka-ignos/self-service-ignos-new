import { notifyPrintError, printOrKeep, waitForPrintNoticeClosed } from "../../../utils/api";
import { apiFetch as fetch } from "../../../utils/api";
import { printPhotoUrl } from "../../../utils/printPhotoUrl.js";
import { getSessionCustomer, sessionPrintQuery, trackPrintFile } from "../../../utils/sessionTracker";
import { findService } from "../../../utils/sessionRates";
import { nextAfterSoftcopyChoice } from "../../../utils/sessionFinish";
import { MAX_PHOTOS, PASFOTO_SIZES, SHEET_W, layoutSheets, perSheet, photosPerSheet, sheetsNeeded, sizeLabel, sizeMm, suggestedQuantities } from "../../../utils/pasfotoSheet.js";
import { usePricing } from "../../../context/PricingContext";
import { useState, useRef, useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { Navigation } from "../../components/Navigation";
import { BrutalistButton } from "../../components/BrutalistButton";
import { ImageWithFallback } from "../../components/figma/ImageWithFallback";
import { Minus, Plus, Printer } from "lucide-react";
import {
  preloadGallery,
  subscribeToProgress,
  type PreloadProgress,
} from "../../../utils/photoPreloader";

// ── Canvas sizes (HD) ────────────────────────────────────────
const RATIO_OPTIONS = [
  {
    id: "3x4",
    label: "3 × 4",
    desc: "Pas foto standar KTP / ijazah",
    canvasW: 3000,
    canvasH: 4000,
    aspect: 3 / 4,
    badge: "Paling Umum",
  },
  {
    id: "2x3",
    label: "2 × 3",
    desc: "Pas foto kecil / dompet",
    canvasW: 2000,
    canvasH: 3000,
    aspect: 2 / 3,
    badge: null,
  },
  {
    id: "1x1",
    label: "1 × 1",
    desc: "Pas foto kotak / visa",
    canvasW: 3000,
    canvasH: 3000,
    aspect: 1 / 1,
    badge: null,
  },
  {
    id: "4x6",
    label: "4 × 6",
    desc: "Pas foto SKCK",
    canvasW: 4000,
    canvasH: 6000,
    aspect: 4 / 6,
    badge: null,
  },
  {
    id: "5x7",
    label: "5 × 7",
    desc: "Pas foto ukuran 5R / tanda tangan",
    canvasW: 5000,
    canvasH: 7000,
    aspect: 5 / 7,
    badge: null,
  },
];

// ── SlotImage inline (with correct object-cover clamp) ────────
const SHEET_PX = { w: 2400, h: 3600 }; // 4R at 600 dpi

/** The option for a size; sold as a service, a size is any "width x height" in cm. */
const ratioFor = (id?: string) => {
  const option = RATIO_OPTIONS.find((r) => r.id === id);
  if (option || !id) return option;
  const [w, h] = sizeMm(id);
  return { id, label: sizeLabel(id).replace(" cm", ""), desc: "Ukuran lain", canvasW: w * 40, canvasH: h * 40, aspect: w / h, badge: null };
};

interface SlotImageProps {
  src: string;
  slotW: number;
  slotH: number;
  transform: { scale: number; x: number; y: number };
  onTransformChange: (t: { scale: number; x: number; y: number }) => void;
}

function SlotImage({
  src,
  slotW,
  slotH,
  transform,
  onTransformChange,
}: SlotImageProps) {
  const { scale, x, y } = transform;
  const isDragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  const imgAspect = imgSize ? imgSize.w / imgSize.h : 1;
  const frameAspect = slotW / slotH;
  let coverW: number, coverH: number;
  if (imgSize && imgAspect > frameAspect) {
    coverH = slotH;
    coverW = imgAspect * slotH;
  } else {
    coverW = slotW;
    coverH = imgSize ? slotW / imgAspect : slotH;
  }

  const clamp = useCallback(
    (newScale: number, newX: number, newY: number) => {
      if (!imgSize) return { scale: newScale, x: newX, y: newY };
      const iA = imgSize.w / imgSize.h;
      const fA = slotW / slotH;
      let bW: number, bH: number;
      if (iA > fA) {
        bH = slotH;
        bW = iA * slotH;
      } else {
        bW = slotW;
        bH = slotW / iA;
      }
      const sW = bW * newScale;
      const sH = bH * newScale;
      const maxX = Math.max(0, (sW - slotW) / 2);
      const maxY = Math.max(0, (sH - slotH) / 2);
      return {
        scale: newScale,
        x: Math.min(maxX, Math.max(-maxX, newX)),
        y: Math.min(maxY, Math.max(-maxY, newY)),
      };
    },
    [imgSize, slotW, slotH],
  );

  useEffect(() => {
    if (!imgSize) return;
    onTransformChange(clamp(transform.scale, transform.x, transform.y));
  }, [imgSize]);

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      const newScale = Math.min(5, Math.max(1, scale + delta));
      onTransformChange(clamp(newScale, x, y));
    },
    [scale, x, y, clamp, onTransformChange],
  );

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    lastPos.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isDragging.current) return;
      e.preventDefault();
      const dx = e.clientX - lastPos.current.x;
      const dy = e.clientY - lastPos.current.y;
      lastPos.current = { x: e.clientX, y: e.clientY };
      onTransformChange(clamp(scale, x + dx, y + dy));
    },
    [scale, x, y, clamp, onTransformChange],
  );

  const handleMouseUp = useCallback(() => {
    isDragging.current = false;
  }, []);

  const offsetX = (slotW - coverW * scale) / 2 + x;
  const offsetY = (slotH - coverH * scale) / 2 + y;

  return (
    <div
      className="relative w-full h-full overflow-hidden"
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      style={{ cursor: isDragging.current ? "grabbing" : "grab" }}
    >
      <div
        style={{
          position: "absolute",
          width: coverW * scale,
          height: coverH * scale,
          left: offsetX,
          top: offsetY,
          pointerEvents: "none",
        }}
      >
        <ImageWithFallback
          src={src}
          alt="pas foto"
          className="w-full h-full select-none"
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget as HTMLImageElement;
            setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
          }}
          style={{ display: "block", objectFit: "fill" }}
        />
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────
export function PasFotoPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { pricing, formatPrice } = usePricing();
  // Sold as a service on the home screen (utils/homeServices.ts): the sheets are counted for the
  // receipt, and the session goes on to the softcopy. Several photos then share a 4R sheet, by the
  // rules of the booking web (utils/pasfotoSheet.js). Without it (the shortcut) this page only prints.
  const service = findService(pricing.services, location.state?.serviceId);
  const sheetsDone = Number(location.state?.pasfotoSheets) || 0;
  // Package without printing: same steps, one file per size goes into the softcopy and nothing to the printer.
  const softcopyOnly = !!service && !service.sheets;
  const doneBefore = Object.keys(location.state?.pasfotoPrints ?? {}).length > 0;
  // A booked customer has the sheets paid in the booking.
  const [booking] = useState(() => (location.state?.serviceId ? getSessionCustomer().booking : undefined));
  const sheetsLeft = Math.max(0, (service ? booking?.sheets ?? service.sheets ?? 0 : 0) - sheetsDone);
  const [finishing, setFinishing] = useState(false);
  const finishSession = async () => {
    setFinishing(true);
    navigate(await nextAfterSoftcopyChoice(), { state: location.state });
  };
  // Service only: photos per size ({ "3x4": 10 }), and the size the customer sets themself.
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [quantitiesEdited, setQuantitiesEdited] = useState(false);
  const [custom, setCustom] = useState({ w: 3.5, h: 4.5 });
  const customSize = `${custom.w}x${custom.h}`.replace(/\./g, ",");
  const sheets = service ? sheetsNeeded(quantities, service.perSheet) : 0;
  const photoCount = Object.values(quantities).reduce((sum, n) => sum + n, 0);
  const extraSheets = Math.max(0, sheets - sheetsLeft);
  const chooseSizes = (sizes: string[]) => {
    if (softcopyOnly) return setQuantities(Object.fromEntries(sizes.map((size) => [size, 1])));
    const suggested = suggestedQuantities(sizes, sheetsLeft, service?.perSheet);
    setQuantities(Object.fromEntries(sizes.map((size) => [size, quantitiesEdited ? quantities[size] ?? suggested[size] : suggested[size]])));
  };
  const [printQty, setPrintQty] = useState<number | null>(null);
  const [tempQty, setTempQty] = useState<number>(1);
  const [selectedRatios, setSelectedRatios] = useState<Record<number, string>>(
    {},
  );
  const [ratiosSelected, setRatiosSelected] = useState<boolean>(false);
  const [ratioSelectIndex, setRatioSelectIndex] = useState<number>(0);
  const [photoGallery, setPhotoGallery] = useState<
    { thumb: string; full: string }[]
  >([]);
  const [filledSlots, setFilledSlots] = useState<Record<number, string | null>>(
    {},
  );
  const [transforms, setTransforms] = useState<
    Record<number, { scale: number; x: number; y: number }>
  >({});
  const [activeArrangeIndex, setActiveArrangeIndex] = useState<number>(0);
  const [slotSizes, setSlotSizes] = useState<
    Record<number, { w: number; h: number }>
  >({});
  const [printing, setPrinting] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);
  // Files saved but not printed (no printer profile / printer offline): staff print them later.
  const [printPending, setPrintPending] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const slotRef = useRef<HTMLDivElement>(null);
  const [preloadStatus, setPreloadStatus] = useState<PreloadProgress>({
    loaded: 0,
    total: 0,
    isDone: false,
  });

  const ratio = ratioFor(selectedRatios[activeArrangeIndex]);
  const slotSize = slotSizes[activeArrangeIndex] || null;
  const canPrint =
    printQty !== null &&
    Array.from({ length: printQty }, (_, i) => i).every((i) => filledSlots[i]);

  useEffect(() => {
    const unsubscribeProgress = subscribeToProgress((progress) => {
      setPreloadStatus(progress);
    });

    const updateFromCache = () => {
      const cached = sessionStorage.getItem("gallery");
      if (cached) {
        setPhotoGallery((prev) => {
          // Results made on this page are in the photos folder too: not a photo to choose.
          const parsed = JSON.parse(cached).filter((p: { full: string }) => !/\/pasfoto-[^/]*-\d{13}\.(png|jpg)$/.test(p.full));
          if (JSON.stringify(prev) !== JSON.stringify(parsed)) {
            return parsed;
          }
          return prev;
        });
      }
    };

    updateFromCache();
    preloadGallery(200).then(updateFromCache);

    const interval = setInterval(() => {
      preloadGallery(200).then(updateFromCache);
    }, 3000);

    return () => {
      unsubscribeProgress();
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (slotRef.current) {
        const w = slotRef.current.offsetWidth;
        const h = slotRef.current.offsetHeight;
        setSlotSizes((prev) => ({ ...prev, [activeArrangeIndex]: { w, h } }));
      }
    }, 100);
    return () => clearTimeout(timeout);
  }, [activeArrangeIndex, selectedRatios, filledSlots]);

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = src;
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Foto tidak bisa dibuka. Coba lagi, atau pilih foto lain."));
    });

  /** The chosen photo as the customer cropped it. */
  const renderPhoto = async (index: number, slotW: number, slotH: number): Promise<HTMLCanvasElement> => {
    const canvas = document.createElement("canvas");
    canvas.width = slotW;
    canvas.height = slotH;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // White background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, slotW, slotH);

    const img = await loadImage(printPhotoUrl(filledSlots[index]!));

    const imgAspect = img.width / img.height;
    const frameAspect = slotW / slotH;

    let baseW: number, baseH: number;
    if (imgAspect > frameAspect) {
      baseH = slotH;
      baseW = imgAspect * slotH;
    } else {
      baseW = slotW;
      baseH = slotW / imgAspect;
    }

    const t = transforms[index] || { scale: 1, x: 0, y: 0 };
    const scaledW = baseW * t.scale;
    const scaledH = baseH * t.scale;

    const sSize = slotSizes[index];
    const ratioX = sSize ? slotW / sSize.w : 1;
    const ratioY = sSize ? slotH / sSize.h : 1;

    const drawX = (slotW - scaledW) / 2 + t.x * ratioX;
    const drawY = (slotH - scaledH) / 2 + t.y * ratioY;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, slotW, slotH);
    ctx.clip();
    ctx.drawImage(img, drawX, drawY, scaledW, scaledH);
    ctx.restore();
    return canvas;
  };

  /** 4R sheets with all photos in place, and a thin line around each to cut along. */
  const renderSheets = async (): Promise<HTMLCanvasElement[]> => {
    const px = SHEET_PX.w / SHEET_W;
    const photos: Record<string, HTMLCanvasElement> = {};
    for (const [index, size] of Object.entries(selectedRatios)) {
      const [w, h] = sizeMm(size);
      photos[size] = await renderPhoto(Number(index), Math.round(w * px), Math.round(h * px));
    }
    return layoutSheets(quantities, service?.perSheet).map((sheet) => {
      const canvas = document.createElement("canvas");
      canvas.width = SHEET_PX.w;
      canvas.height = SHEET_PX.h;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#b5b5b5";
      ctx.lineWidth = 3;
      for (const p of sheet) {
        const [x, y, w, h] = [p.x, p.y, p.w, p.h].map((mm) => Math.round(mm * px));
        ctx.save();
        if (p.turned) {
          ctx.translate(x + w, y);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(photos[p.size], 0, 0, h, w);
        } else ctx.drawImage(photos[p.size], x, y, w, h);
        ctx.restore();
        ctx.strokeRect(x - 1.5, y - 1.5, w + 3, h + 3);
      }
      return canvas;
    });
  };

  const renderSingle = (index: number) => {
    const option = ratioFor(selectedRatios[index])!;
    return renderPhoto(index, option.canvasW, option.canvasH);
  };

  const canvasUrl = (canvas: HTMLCanvasElement) =>
    new Promise<string>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error("Preview gagal dibuat."))), "image/png", 1),
    );

  const sendPrint = async (canvas: HTMLCanvasElement, label: string) => {
    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject("Failed")), "image/png", 1),
    );

    const formData = new FormData();
    const filename = `pasfoto-${label}-${Date.now()}.png`;
    formData.append("file", blob, filename);
    if (service) trackPrintFile(filename);

    await fetch(
      `http://localhost:5000/api/save-print?label=pasfoto-${label}&printProfile=pasfoto${sessionPrintQuery()}`,
      {
        method: "POST",
        body: formData,
      },
    );
  };

  /** Softcopy only: the cropped photo as a JPG. Without a print profile the server only keeps the file. */
  const saveSoftcopy = async (index: number) => {
    const canvas = await renderSingle(index);
    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Pas foto gagal dibuat."))), "image/jpeg", 0.95),
    );
    const filename = `pasfoto-softcopy-${selectedRatios[index]}-${Date.now()}.jpg`;
    const formData = new FormData();
    formData.append("file", blob, filename);
    const res = await fetch(`http://localhost:5000/api/save-print?label=pasfoto-softcopy${sessionPrintQuery()}`, { method: "POST", body: formData });
    if (!res.ok) throw new Error("Pas foto gagal disimpan.");
    trackPrintFile(filename);
  };

  /** Adds what was just made to the session, for the receipt. */
  const countPrints = (madeSheets: number) => {
    const prints = { ...location.state?.pasfotoPrints };
    for (const [size, n] of Object.entries(quantities)) prints[size] = (prints[size] ?? 0) + n;
    navigate("/pasfoto", { replace: true, state: { ...location.state, pasfotoSheets: sheetsDone + madeSheets, pasfotoPrints: prints } });
  };

  const handlePrint = async () => {
    try {
      setPrinting(true);
      if (softcopyOnly) {
        for (let i = 0; i < (printQty || 0); i++) await saveSoftcopy(i);
        countPrints(0);
        setSuccessOpen(true);
        return;
      }
      const qty = printQty || 1;
      let allSent = true;
      const sheetCanvases = service ? await renderSheets() : [];
      for (let i = 0; i < (service ? sheetCanvases.length : qty); i++) {
        const sent = await printOrKeep(async () =>
          service ? sendPrint(sheetCanvases[i], "4R") : sendPrint(await renderSingle(i), selectedRatios[i]));
        if (!sent) allSent = false;
      }
      // Printer not set up or offline: the pop-up told the customer; once it is closed the session goes on.
      if (!allSent) await waitForPrintNoticeClosed();
      setPrintPending(!allSent);
      if (service) countPrints(sheets);
      setSuccessOpen(true);
    } catch (err) {
      console.error("PRINT ERROR:", err);
      notifyPrintError(err, softcopyOnly ? "Pas foto belum tersimpan" : undefined);
    } finally {
      setPrinting(false);
    }
  };

  const handlePreview = async () => {
    const canvases = service && !softcopyOnly ? await renderSheets() : [await renderSingle(activeArrangeIndex)];
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
    setPreviewUrls(await Promise.all(canvases.map(canvasUrl)));
    setPreviewOpen(true);
  };

  // ── Step 1 (sold as a service): sizes and photos per size ──
  if (service && printQty === null) {
    const sizes = Object.keys(quantities);
    const customOn = sizes.some((size) => !PASFOTO_SIZES.includes(size));
    const customProblem = PASFOTO_SIZES.includes(customSize) ? "Ukuran ini sudah ada di pilihan. Pilih yang itu saja."
      : perSheet(customSize) ? "" : "Ukuran ini tidak muat di kertas 4R.";
    const changeCustom = (next: { w: number; h: number }) => {
      if (next.w < 1 || next.w > 10 || next.h < 1 || next.h > 15) return;
      setCustom(next);
      const size = `${next.w}x${next.h}`.replace(/\./g, ",");
      const kept = sizes.filter((s) => PASFOTO_SIZES.includes(s));
      if (customOn) chooseSizes(PASFOTO_SIZES.includes(size) || !perSheet(size) ? kept : [...kept, size]);
    };
    const stepper = (label: string, value: string | number, less: () => void, more: () => void, lessOff = false, moreOff = false) => (
      <div className="flex items-center gap-3">
        <button data-kiosk-ui="control" type="button" aria-label={`Kurangi ${label}`} disabled={lessOff} onClick={less}
          className="w-14 h-14 border-4 border-black rounded-xl bg-white flex items-center justify-center disabled:opacity-30"><Minus size={24} strokeWidth={3} /></button>
        <span className="min-w-[72px] text-center text-3xl font-bold select-none">{value}</span>
        <button data-kiosk-ui="control" type="button" aria-label={`Tambah ${label}`} disabled={moreOff} onClick={more}
          className="w-14 h-14 border-4 border-black rounded-xl bg-white flex items-center justify-center disabled:opacity-30"><Plus size={24} strokeWidth={3} /></button>
      </div>
    );
    const setCount = (size: string, n: number) => {
      setQuantitiesEdited(true);
      setQuantities((prev) => ({ ...prev, [size]: Math.min(MAX_PHOTOS, Math.max(1, n)) }));
    };
    return (
      <div className="kiosk-screen min-h-screen bg-gray-100 flex flex-col">
        <Navigation currentStep={1} totalSteps={2} />
        <div className="flex-1 flex items-center justify-center pt-28 pb-8 px-8">
          <div data-kiosk-ui="surface" className="max-w-4xl w-full bg-white border-4 border-black rounded-3xl p-10 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
            <h1 className="text-5xl font-bold mb-2 text-center">Ukuran Pas Foto</h1>
            <p className="text-xl text-gray-600 mb-8 text-center">{softcopyOnly ? "Pilih satu ukuran atau lebih untuk softcopy-mu" : "Pilih satu ukuran atau lebih, lalu atur jumlah fotonya"}</p>
            <div className="space-y-4">
              {[...PASFOTO_SIZES, "lain"].map((option) => {
                const other = option === "lain";
                const size = other ? customSize : option;
                const active = other ? customOn : sizes.includes(option);
                const blocked = other && !active && customProblem !== "";
                return (
                  <div key={option} data-kiosk-ui="surface" data-kiosk-selected={active}
                    className={`border-4 border-black rounded-2xl bg-white ${active ? "" : "opacity-80"}`}>
                    <div className="flex items-center gap-4 p-4 min-h-[88px]">
                      <button type="button" role="checkbox" aria-checked={active} disabled={blocked}
                        onClick={() => chooseSizes(active ? sizes.filter((s) => s !== size) : [...sizes, size])}
                        className="flex-1 flex items-center gap-4 text-left cursor-pointer disabled:cursor-default">
                        <span data-kiosk-ui="icon" className={`w-9 h-9 flex-shrink-0 rounded-lg border-4 border-black flex items-center justify-center text-xl font-black ${active ? "bg-black text-white" : "bg-white"}`}>{active ? "✓" : ""}</span>
                        <span>
                          <span className="block text-2xl font-bold">{other && !active ? "Ukuran lain" : sizeLabel(size)}</span>
                          <span className="block text-base text-gray-600">{blocked ? customProblem : softcopyOnly ? RATIO_OPTIONS.find((r) => r.id === size)?.desc ?? "Atur lebar dan tingginya" : `1 lembar isi ${photosPerSheet(size, service.perSheet)} foto`}</span>
                        </span>
                      </button>
                      {active && !softcopyOnly && stepper(`foto ${sizeLabel(size)}`, quantities[size], () => setCount(size, quantities[size] - 1), () => setCount(size, quantities[size] + 1), quantities[size] <= 1, quantities[size] >= MAX_PHOTOS)}
                    </div>
                    {other && (active || blocked) && (
                      <div className="flex flex-wrap items-center gap-x-10 gap-y-3 px-4 pb-4 text-lg font-bold">
                        <span className="flex items-center gap-3">Lebar {stepper("lebar", String(custom.w).replace(".", ","), () => changeCustom({ ...custom, w: custom.w - 0.5 }), () => changeCustom({ ...custom, w: custom.w + 0.5 }), custom.w <= 1, custom.w >= 10)}</span>
                        <span className="flex items-center gap-3">Tinggi {stepper("tinggi", String(custom.h).replace(".", ","), () => changeCustom({ ...custom, h: custom.h - 0.5 }), () => changeCustom({ ...custom, h: custom.h + 0.5 }), custom.h <= 1, custom.h >= 15)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-6 text-xl font-bold text-center" aria-live="polite">
              {softcopyOnly ? "Satu file untuk tiap ukuran, tanpa cetak."
                : !sheets ? (sheetsLeft > 0 ? `Sudah termasuk ${sheetsLeft} lembar kertas 4R. Lembar berikutnya ${formatPrice(service.sheetPrice ?? 0)}.` : `Tiap lembar kertas 4R ${formatPrice(service.sheetPrice ?? 0)}.`)
                : !extraSheets ? `Perlu ${sheets} lembar kertas 4R, sudah termasuk paket.`
                : `Perlu ${sheets} lembar kertas 4R${sheetsLeft > 0 ? `, ${sheetsLeft} sudah termasuk` : ""}. Tambahan ${formatPrice(extraSheets * (service.sheetPrice ?? 0))}.`}
            </p>
            <div className="mt-6 flex gap-4">
              <BrutalistButton variant="outline" className="w-full" disabled={finishing}
                onClick={() => (doneBefore ? void finishSession() : navigate(-1))}>
                {doneBefore ? (softcopyOnly ? "Selesai" : "Selesai mencetak") : "← Kembali"}
              </BrutalistButton>
              <BrutalistButton className="w-full" disabled={!sheets}
                onClick={() => {
                  // Keep the photo already chosen for a size when the customer comes back to add another.
                  const before = Object.fromEntries(Object.entries(selectedRatios).map(([i, size]) => [size, Number(i)]));
                  setFilledSlots(Object.fromEntries(sizes.map((size, i) => [i, filledSlots[before[size]] ?? null])));
                  setTransforms(Object.fromEntries(sizes.map((size, i) => [i, transforms[before[size]] ?? { scale: 1, x: 0, y: 0 }])));
                  setSelectedRatios(Object.fromEntries(sizes.map((size, i) => [i, size])));
                  setSlotSizes({});
                  setRatiosSelected(true);
                  setActiveArrangeIndex(0);
                  setPrintQty(sizes.length);
                }}>
                Pilih Foto →
              </BrutalistButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Step 1: Input Jumlah Cetak ─────────────────────────────
  if (printQty === null) {
    return (
      <div className="kiosk-screen min-h-screen bg-gray-100 flex flex-col justify-between">
        <Navigation currentStep={1} totalSteps={3} />

        <div className="flex-1 flex items-center justify-center pt-32 pb-8 px-8">
          <div data-kiosk-ui="surface" className="max-w-2xl w-full bg-white border-4 border-black rounded-3xl p-16 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
            <div className="text-center">
              <div className="mb-8">
                <div data-kiosk-ui="icon" className="w-24 h-24 bg-black rounded-full flex items-center justify-center mx-auto mb-6 border-4 border-black">
                  <Printer size={48} className="text-white" strokeWidth={3} />
                </div>
                <h1 className="text-5xl font-bold mb-4">
                  Jumlah Cetak Pas Foto
                </h1>
                <p className="text-2xl text-gray-600">
                  Tentukan jumlah lembar pas foto yang ingin dicetak
                </p>
              </div>

              <div className="my-12">
                <div className="flex items-center justify-center gap-8">
                  <BrutalistButton
                    size="md"
                    variant="outline"
                    onClick={() => {
                      if (tempQty > 1) setTempQty(tempQty - 1);
                    }}
                    disabled={tempQty <= 1}
                    className="w-20 h-20 p-0 flex items-center justify-center cursor-pointer"
                  >
                    <Minus size={32} strokeWidth={4} />
                  </BrutalistButton>

                  <div data-kiosk-ui="surface" className="text-9xl font-bold min-w-[200px] text-center border-8 border-black rounded-3xl py-8 px-12 bg-white select-none">
                    {tempQty}
                  </div>

                  <BrutalistButton
                    size="md"
                    variant="outline"
                    onClick={() => {
                      if (tempQty < 15) setTempQty(tempQty + 1);
                    }}
                    disabled={tempQty >= 15}
                    className="w-20 h-20 p-0 flex items-center justify-center cursor-pointer"
                  >
                    <Plus size={32} strokeWidth={4} />
                  </BrutalistButton>
                </div>
              </div>

              <div className="mt-12 flex flex-col gap-4">
                <BrutalistButton
                  onClick={() => {
                    setPrintQty(tempQty);
                    setSelectedRatios({});
                    setRatioSelectIndex(0);
                    setRatiosSelected(false);
                  }}
                  className="w-full"
                >
                  Lanjutkan ke Pilih Ukuran →
                </BrutalistButton>
                <button data-kiosk-ui="control"
                  onClick={() => navigate(-1)}
                  className="text-xl font-bold border-4 border-black px-12 py-4 bg-white hover:bg-black hover:text-white transition-colors rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-1 hover:translate-y-1"
                >
                  ← Kembali
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Step 2: Pilih Rasio ────────────────────────────────────
  if (!ratiosSelected) {
    const allRatiosSelected =
      printQty !== null &&
      Array.from({ length: printQty }, (_, i) => i).every(
        (i) => selectedRatios[i],
      );

    return (
      <div className="kiosk-screen h-[100dvh] overflow-hidden bg-gray-100 flex flex-col">
        <Navigation currentStep={2} totalSteps={3} />

        <div className="pt-32 pb-8 px-8 flex-1 overflow-hidden">
          <div className="max-w-[1600px] mx-auto h-full flex flex-col">
            <div className="text-center mb-8">
              <h1 className="text-5xl font-bold mb-2">Cetak Pas Foto</h1>
              <p className="text-2xl text-gray-600">
                Pilih ukuran untuk Cetak #{ratioSelectIndex + 1} dari {printQty}
              </p>
            </div>

            <div className="grid grid-cols-12 gap-8 flex-1 overflow-hidden">
              {/* LEFT COLUMN: Size options */}
              <div className="col-span-8 overflow-y-auto pr-2 pb-10">
                <div className="grid grid-cols-3 gap-6">
                  {RATIO_OPTIONS.map((opt) => {
                    const isCurrentSelected =
                      selectedRatios[ratioSelectIndex] === opt.id;
                    return (
                      <button data-kiosk-ui="control"
                        key={opt.id}
                        onClick={() => {
                          setSelectedRatios((prev) => ({
                            ...prev,
                            [ratioSelectIndex]: opt.id,
                          }));
                          if (ratioSelectIndex < (printQty || 1) - 1) {
                            setRatioSelectIndex((prev) => prev + 1);
                          } else {
                            setRatiosSelected(true);
                            setActiveArrangeIndex(0);
                          }
                        }}
                        className={`group relative flex flex-col items-center bg-white border-4 border-black rounded-2xl p-6 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-1 hover:translate-y-1 transition-all duration-150 cursor-pointer
                          ${isCurrentSelected ? "ring-8 ring-black" : ""}`}
                      >
                        {opt.badge && (
                          <span data-kiosk-ui="badge" className="absolute -top-3 left-1/2 -translate-x-1/2 bg-yellow-300 border-2 border-black text-black text-xs font-black px-3 py-1 rounded-full whitespace-nowrap">
                            {opt.badge}
                          </span>
                        )}

                        {/* Visual ratio preview */}
                        <div
                          className="flex items-center justify-center w-full mb-4"
                          style={{ height: 100 }}
                        >
                          <div data-kiosk-ui="surface"
                            className="bg-gray-900 border-4 border-black group-hover:bg-black transition-colors"
                            style={{
                              width:
                                opt.aspect >= 1
                                  ? 80
                                  : Math.round(80 * opt.aspect),
                              height:
                                opt.aspect >= 1
                                  ? Math.round(80 / opt.aspect)
                                  : 80,
                              maxHeight: 100,
                              maxWidth: 100,
                            }}
                          />
                        </div>

                        <p className="text-3xl font-black mb-1">{opt.label}</p>
                        <p className="text-base text-gray-500 font-medium text-center leading-snug">
                          {opt.desc}
                        </p>
                        <p className="text-xs text-gray-400 mt-2 font-mono">
                          {opt.canvasW.toLocaleString()} ×{" "}
                          {opt.canvasH.toLocaleString()} px
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex justify-center mt-10">
                  <button data-kiosk-ui="control"
                    onClick={() => {
                      if (ratioSelectIndex > 0) {
                        setRatioSelectIndex((prev) => prev - 1);
                      } else {
                        setPrintQty(null);
                      }
                    }}
                    className="text-xl font-bold border-4 border-black px-12 py-4 bg-white hover:bg-black hover:text-white transition-colors rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-1 hover:translate-y-1"
                  >
                    ← Kembali
                  </button>
                </div>
              </div>

              {/* RIGHT COLUMN: Selection Summary */}
              <div data-kiosk-ui="surface" className="col-span-4 bg-white border-4 border-black rounded-2xl p-6 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] overflow-y-auto flex flex-col h-[70vh]">
                <h2 className="text-2xl font-bold mb-6 border-b-4 border-black pb-3">
                  Daftar Pilihan Cetak
                </h2>

                <div className="space-y-4 flex-1">
                  {Array.from({ length: printQty || 1 }, (_, idx) => {
                    const selectedRatioId = selectedRatios[idx];
                    const ratioOpt = RATIO_OPTIONS.find(
                      (r) => r.id === selectedRatioId,
                    );
                    const isActive = ratioSelectIndex === idx;

                    return (
                      <div data-kiosk-selected={isActive} data-kiosk-ui="surface"
                        key={idx}
                        onClick={() => {
                          setRatioSelectIndex(idx);
                        }}
                        className={`p-4 border-4 border-black rounded-xl flex items-center gap-4 transition-all cursor-pointer
                          ${isActive ? "bg-black text-white" : "bg-white text-black hover:bg-gray-50"}
                          ${selectedRatioId ? "shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]" : "border-dashed border-gray-300 shadow-none opacity-50"}`}
                      >
                        <div data-kiosk-selected={isActive} data-kiosk-ui="icon"
                          className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg border-2 border-black
                          ${isActive ? "bg-white text-black" : "bg-black text-white"}`}
                        >
                          {idx + 1}
                        </div>
                        <div className="flex-1">
                          <p className="font-bold text-lg">Cetak {idx + 1}</p>
                          <p
                            className={`text-sm ${isActive ? "text-gray-300" : "text-gray-500"}`}
                          >
                            {ratioOpt
                              ? `${ratioOpt.label} — ${ratioOpt.desc}`
                              : "Belum dipilih"}
                          </p>
                        </div>
                        {selectedRatioId && (
                          <div data-kiosk-ui="icon" className="w-8 h-8 flex items-center justify-center bg-green-100 text-green-700 border-2 border-green-600 rounded-full text-base font-black">
                            ✓
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {allRatiosSelected && (
                  <div data-kiosk-ui="divider" className="mt-6 border-t-4 border-black pt-6">
                    <BrutalistButton
                      onClick={() => {
                        setRatiosSelected(true);
                        setActiveArrangeIndex(0);
                      }}
                      className="w-full"
                    >
                      Lanjutkan →
                    </BrutalistButton>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Step 3: Susun Foto ─────────────────────────────────────
  return (
    <div className="kiosk-screen h-[100dvh] overflow-hidden bg-gray-100 flex flex-col">
      <Navigation currentStep={service ? 2 : 3} totalSteps={service ? 2 : 3} />

      <div className="pt-32 px-8 flex-1 overflow-hidden">
        <div className="w-full mx-auto h-full flex flex-col">
          <div className="my-5 text-center">
            <h1 className="text-5xl font-bold mb-2">Pas Foto {ratio?.label}</h1>
            <p className="text-xl text-gray-600">
              Pilih foto lalu sesuaikan posisinya
            </p>
          </div>

          {/* Tabs for selecting print copies */}
          {printQty && printQty > 1 && (
            <div className="flex gap-3 justify-center mb-6 overflow-x-auto py-2">
              {Array.from({ length: printQty }, (_, idx) => {
                const isActive = activeArrangeIndex === idx;
                const ratioId = selectedRatios[idx];
                const ratioOpt = ratioFor(ratioId);
                const hasPhoto = !!filledSlots[idx];
                return (
                  <button data-kiosk-selected={isActive} data-kiosk-ui="control"
                    key={idx}
                    onClick={() => setActiveArrangeIndex(idx)}
                    className={`text-lg px-6 py-3 font-bold border-4 border-black rounded-xl transition-all cursor-pointer shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none relative
                      ${
                        isActive
                          ? "bg-black text-white translate-x-0.5 translate-y-0.5 shadow-none"
                          : "bg-white text-black hover:bg-gray-100"
                      }`}
                  >
                    {hasPhoto && (
                      <span data-kiosk-ui="badge" className="absolute -top-2.5 -right-2.5 w-6 h-6 bg-green-400 border-2 border-black rounded-full text-xs text-black flex items-center justify-center font-black">
                        ✓
                      </span>
                    )}
                    {softcopyOnly ? sizeLabel(ratioId) : service ? `${sizeLabel(ratioId)} · ${quantities[ratioId]} foto` : `Cetak ${idx + 1} (${ratioOpt?.label || "Pilih Ukuran"})`}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-12 gap-8 flex-1 overflow-hidden mb-5 max-h-[80dvh]">
            {/* LEFT — Gallery */}
            <div className="col-span-8 h-full">
              <div data-kiosk-ui="surface" className="bg-white border-4 border-black rounded-2xl p-6 h-full shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
                <div className="flex justify-between items-center mb-4">
                  <h2 className="text-2xl font-bold">Pilih Foto</h2>
                  {!preloadStatus.isDone && preloadStatus.total > 0 && (
                    <span data-kiosk-ui="badge" className="bg-yellow-300 border-2 border-black px-3 py-1 font-bold text-sm shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] animate-pulse">
                      ⏳ Memuat foto ({preloadStatus.loaded}/
                      {preloadStatus.total})...
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-3 max-h-[850px] overflow-y-auto pr-2">
                  {photoGallery.length === 0
                    ? Array.from({ length: 10 }).map((_, idx) => (
                        <div data-kiosk-ui="surface"
                          key={idx}
                          className="relative aspect-square bg-gray-200 animate-pulse border-4 border-black rounded-xl overflow-hidden flex items-center justify-center min-h-[120px]"
                        >
                          <div className="w-6 h-6 border-4 border-black border-t-transparent rounded-full animate-spin"></div>
                        </div>
                      ))
                    : photoGallery.map((photo, i) => {
                        const isSelected =
                          filledSlots[activeArrangeIndex] === photo.full;
                        return (
                          <div data-kiosk-selected={isSelected} data-kiosk-ui="surface"
                            key={i}
                            onClick={() => {
                              setFilledSlots((prev) => ({
                                ...prev,
                                [activeArrangeIndex]: photo.full,
                              }));
                              setTransforms((prev) => ({
                                ...prev,
                                [activeArrangeIndex]: { scale: 1, x: 0, y: 0 },
                              }));
                            }}
                            className={`relative aspect-square border-4 cursor-pointer overflow-hidden rounded-lg transition-all ${
                              isSelected
                                ? "border-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] scale-95"
                                : "border-gray-200 hover:border-black hover:scale-105"
                            }`}
                          >
                            <ImageWithFallback
                              src={photo.thumb}
                              alt={`Photo ${i + 1}`}
                              className="w-full h-full object-cover"
                              decoding="async"
                            />
                            {isSelected && (
                              <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
                                <div className="bg-black text-white text-xs font-black px-2 py-1 rounded">
                                  ✓ Dipilih
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                </div>
              </div>
            </div>

            {/* RIGHT — Preview slot + actions */}
            <div className="col-span-4 flex flex-col gap-4 h-full min-h-0">
              <div data-kiosk-ui="surface" className="bg-white border-4 border-black rounded-2xl p-5 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex flex-col flex-1 overflow-hidden">
                <div className="flex items-center justify-between mb-3 flex-shrink-0">
                  <h2 className="text-xl font-bold">Preview</h2>
                  <button data-kiosk-ui="control"
                    onClick={() => {
                      if (service) return setPrintQty(null);
                      setRatiosSelected(false);
                      setRatioSelectIndex(activeArrangeIndex);
                    }}
                    className="text-sm font-bold border-2 border-black px-3 py-1 rounded-lg hover:bg-black hover:text-white transition-colors"
                  >
                    Ganti Ukuran
                  </button>
                </div>

                {/* Slot preview */}
                <div className="flex-1 flex items-center justify-center overflow-hidden min-h-0">
                  <div
                    ref={slotRef}
                    className="border-4 border-black bg-white shadow-lg overflow-hidden"
                    style={{
                      aspectRatio: ratio
                        ? `${ratio.canvasW}/${ratio.canvasH}`
                        : "3/4",
                      maxHeight: "100%",
                      maxWidth: "100%",
                      ...(ratio && ratio.aspect >= 1
                        ? { width: "100%", height: "auto" }
                        : { height: "100%", width: "auto" }),
                    }}
                  >
                    {filledSlots[activeArrangeIndex] && slotSize ? (
                      <div className="relative w-full h-full group">
                        <SlotImage
                          src={filledSlots[activeArrangeIndex]!}
                          slotW={slotSize.w}
                          slotH={slotSize.h}
                          transform={
                            transforms[activeArrangeIndex] || {
                              scale: 1,
                              x: 0,
                              y: 0,
                            }
                          }
                          onTransformChange={(newT) =>
                            setTransforms((prev) => ({
                              ...prev,
                              [activeArrangeIndex]: newT,
                            }))
                          }
                        />
                        {/* Tombol hapus */}
                        <button
                          className="absolute top-2 right-2 z-50 w-10 h-10 bg-red-500 hover:bg-red-600 text-white rounded-full border-2 border-white shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFilledSlots((prev) => ({
                              ...prev,
                              [activeArrangeIndex]: null,
                            }));
                            setTransforms((prev) => ({
                              ...prev,
                              [activeArrangeIndex]: { scale: 1, x: 0, y: 0 },
                            }));
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-gray-400 bg-gray-50">
                        <div className="text-5xl mb-3">📷</div>
                        <p className="text-base font-bold text-center px-4">
                          Pilih foto dari galeri
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {filledSlots[activeArrangeIndex] && (
                  <p className="text-xs text-gray-400 text-center mt-2 flex-shrink-0">
                    Scroll untuk zoom · Drag untuk geser
                  </p>
                )}

                {/* Actions */}
                <div className="flex flex-col gap-2 mt-4 flex-shrink-0">
                  {!canPrint && (
                    <p className="text-xs text-red-500 font-bold text-center">
                      Harap lengkapi semua foto sebelum {softcopyOnly ? "menyimpan" : "mencetak"}
                    </p>
                  )}
                  <div className="flex gap-3">
                    <BrutalistButton
                      onClick={handlePreview}
                      disabled={service && !softcopyOnly ? !canPrint : !filledSlots[activeArrangeIndex]}
                      variant="outline"
                      size="sm"
                      className="w-full"
                    >
                      Lihat Preview
                    </BrutalistButton>
                    <BrutalistButton
                      onClick={handlePrint}
                      disabled={!canPrint || printing}
                      size="sm"
                      className="w-full"
                    >
                      {softcopyOnly ? (printing ? "Menyimpan..." : "Simpan Pas Foto") : printing ? "Mencetak..." : "Cetak Pas Foto"}
                    </BrutalistButton>
                  </div>
                </div>
              </div>

              {/* Info card */}
              <div data-kiosk-ui="surface" className="bg-white border-4 border-black rounded-2xl p-4 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex-shrink-0">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-sm font-bold text-gray-500 mb-1">
                      Ukuran Output
                    </p>
                    <p className="text-xl font-black">{ratio?.label}</p>
                  </div>
                  <div>
                    <p className="text-sm font-bold text-gray-500 mb-1">
                      {softcopyOnly ? "Softcopy" : "Jumlah Cetak"}
                    </p>
                    <p className="text-xl font-black">{softcopyOnly ? `${printQty} file` : service ? `${photoCount} foto, ${sheets} lembar` : `${printQty} Lembar`}</p>
                  </div>
                </div>
                {softcopyOnly ? (
                  <p className="text-sm text-gray-500 mt-2">Dikirim bersama semua foto di sesi ini.</p>
                ) : service ? (
                  <p className="text-sm text-gray-500 mt-2">Beberapa foto disusun di kertas 4R, lalu dipotong staf.</p>
                ) : (
                <p className="text-xs text-gray-400 mt-2 font-mono">
                  {ratio?.canvasW.toLocaleString()} ×{" "}
                  {ratio?.canvasH.toLocaleString()} px
                </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Preview */}
      {previewOpen && previewUrls.length > 0 && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div data-kiosk-ui="dialog" className="bg-white p-6 rounded-xl border-4 border-black max-w-lg w-full mx-4">
            <h2 className="text-2xl font-bold mb-4 text-center">
              {softcopyOnly ? "Preview Pas Foto" : "Preview Cetak"}
            </h2>
            <div className="space-y-3 overflow-y-auto" style={{ maxHeight: "60vh" }}>
            {previewUrls.map((url, i) => (
            <img data-kiosk-ui="media"
              key={url}
              src={url}
              alt={softcopyOnly ? "Preview pas foto" : service ? `Lembar ${i + 1}` : "Preview cetak"}
              className="w-full rounded-lg border-4 border-black"
              style={{ maxHeight: "60vh", objectFit: "contain" }}
            />
            ))}
            </div>
            <div className="flex gap-4 mt-4">
              <BrutalistButton
                className="w-full"
                variant="outline"
                onClick={() => setPreviewOpen(false)}
              >
                Tutup
              </BrutalistButton>
              <BrutalistButton
                className="w-full"
                disabled={!canPrint}
                onClick={() => {
                  setPreviewOpen(false);
                  handlePrint();
                }}
              >
                {softcopyOnly ? "Simpan" : "Cetak Sekarang"}
              </BrutalistButton>
            </div>
          </div>
        </div>
      )}

      {/* Modal Sukses */}
      {successOpen && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div data-kiosk-ui="dialog" className="bg-white p-8 rounded-xl border-4 border-black max-w-md w-full mx-4 text-center shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
            <div className="text-6xl mb-4">🎉</div>
            <h2 className="text-3xl font-bold mb-2">{printPending ? "Foto Tersimpan" : "Berhasil!"}</h2>
            <p className="text-xl text-gray-600 mb-8">
              {softcopyOnly ? `${printQty} pas foto masuk ke softcopy-mu.`
                : printPending
                ? "Pas foto kamu sudah tersimpan. Staf akan mencetaknya untukmu ya kak."
                : service ? `${photoCount} pas foto di ${sheets} lembar berhasil dikirim ke printer. Staf akan memotongnya untukmu.`
                : `Semua ${printQty} pas foto berhasil dikirim ke printer.`}
            </p>
            <div className="flex gap-4">
              <BrutalistButton
                className="w-full"
                variant="outline"
                onClick={() => {
                  setSuccessOpen(false);
                  setQuantities({});
                  setQuantitiesEdited(false);
                  setFilledSlots({});
                  setTransforms({});
                  setSelectedRatios({});
                  setRatioSelectIndex(0);
                  setRatiosSelected(false);
                  setPrintQty(null);
                  setTempQty(1);
                  setActiveArrangeIndex(0);
                }}
              >
                {softcopyOnly ? "Buat Lagi" : "Cetak Lagi"}
              </BrutalistButton>
              <BrutalistButton
                className="w-full"
                onClick={() => {
                  if (service) return void finishSession();
                  setSuccessOpen(false);
                  navigate("/");
                }}
                disabled={finishing}
              >
                {service ? "Lanjut" : "Selesai"}
              </BrutalistButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
