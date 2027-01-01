import { notify } from "../../utils/notify";
import { notifyPrintError, printOrKeep, waitForPrintNoticeClosed } from "../../utils/api";
import { useState, useEffect, useRef, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowLeftRight, Eye, RefreshCw } from "lucide-react";
import { BrutalistCard } from "../components/BrutalistCard";
import { BrutalistButton } from "../components/BrutalistButton";
import { Navigation } from "../components/Navigation";
import { ImageWithFallback } from "../components/figma/ImageWithFallback";
import { generatePrint } from "../../utils/print4r";
import { ButtonTemplate } from "../components/ButtonTemplate";
import { SlotImage } from "../components/SlotImage";
import { useTranslation } from "react-i18next";
import { useCountdownTimer } from "../../hooks/useCountdownTimer";
import { TimerExpiredModal } from "../components/TimerExpiredModal";
import { TimerBar } from "../components/TimerBar";
import { ArrangeTour } from "../components/arrange-tour/ArrangeTour";
import { ArrangeTourIntro } from "../components/arrange-tour/ArrangeTourIntro";
import { ARRANGE_TOUR_STEPS, ARRANGE_TOUR_DONE_KEY, galleryLocked, tourStepFor } from "../components/arrange-tour/arrangeTourSteps.js";
import type { CustomSlotDef } from "../../types/template";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { usePricing } from "../../context/PricingContext";
import { nextAfterSoftcopyChoice } from "../../utils/sessionFinish";
import { ChangeTemplateModal } from "../components/ChangeTemplateModal";
import { refitSlots, slotCountOf, swapSlots, toArrangeTemplate } from "../../utils/arrangeSlots.js";
import type { TemplateEntry } from "../../types/template";

import { preloadGallery, subscribeToProgress, type PreloadProgress } from "../../utils/photoPreloader";
import { FALLBACK_STUDIO_NAME } from "../../utils/studioIdentity";

type Template = {
  background: string;
  overlay: string;
  layout:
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
  customSlots?: CustomSlotDef[] | null;
};

const FILTERS = [
  { id: "none", name: "Normal", style: "" },
  { id: "bw", name: "B&W", style: "grayscale(100%)" },
  { id: "sepia", name: "Sepia", style: "sepia(80%)" },
  // { id: "vivid", name: "Vivid", style: "saturate(180%) contrast(110%)" },
  {
    id: "fade",
    name: "Fade",
    style: "brightness(110%) saturate(70%) contrast(90%)",
  },
  { id: "cool", name: "Cool", style: "hue-rotate(30deg) saturate(120%)" },
  // {
  //   id: "warm",
  //   name: "Warm",
  //   style: "sepia(30%) saturate(150%) brightness(105%)",
  // },
  {
    id: "dramatic",
    name: "Dramatic",
    style: "contrast(140%) brightness(90%) saturate(80%)",
  },
];

// ─── Layout 8 constants ───────────────────────────────
const L8_PRINT_W = 2400;
const L8_PRINT_H = 3600;
const L8_X0 = 61 * 2; // = 122
const L8_X1 = 661 * 2; // = 1322
const L8_Y0 = 274 * 2; // = 548
const L8_SLOT_W = 479 * 2; // = 958
const L8_SLOT_H = 339 * 2; // = 678
const L8_GAP_Y = 10 * 2; // = 20

// ─── Layout 6 constants (diukur dari background template, di-scale ke print canvas 2400×3600) ──
const L6_PRINT_W = 2400;
const L6_PRINT_H = 3600;
const L6_X0 = 129.6; // left edge kolom 1
const L6_Y0 = 315.0; // top edge baris 1
const L6_SLOT_W = 939.8; // lebar slot
const L6_SLOT_H = 743.4; // tinggi slot
const L6_X1 = 1334.1; // left edge kolom 2
const L6_GAP_Y = 149.4; // gap antar baris

// Posisi kolom 2 (mirror dari kanan)
// L6_X1 = 1334.1 → slot 2 mulai di x=1334.1 dalam print canvas

const createFlippedImage = (
  src: string,
  flipX: boolean,
  flipY: boolean,
): Promise<string> => {
  return new Promise((resolve) => {
    if (!flipX && !flipY) return resolve(src);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.translate(flipX ? canvas.width : 0, flipY ? canvas.height : 0);
        ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL("image/jpeg", 0.95));
      } else {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
};

export function PhotoArrangement() {
  const location = useLocation();
  const navigate = useNavigate();
  const { pricing } = usePricing();

  let studioName = FALLBACK_STUDIO_NAME;
  let themeConfig: any = null;
  try {
    const { theme } = useKioskTheme();
    themeConfig = theme;
    if (theme.studioName) studioName = theme.studioName;
  } catch {}

  const peopleCount = location.state?.peopleCount || 1;
  const joinedBonus = location.state?.joinedBonus || false;
  const coupleMode = location.state?.coupleMode ?? false;
  const regularCount = coupleMode ? 1 : peopleCount;

  const { t } = useTranslation();

  let totalPrint = peopleCount;
  if (joinedBonus) {
    totalPrint = peopleCount * 2;
  }

  // State, not a constant: "Ganti Template" swaps the template of one print on this screen.
  const [templates, setTemplates] = useState<Template[]>(() => location.state?.templates || []);
  const [activeTemplate, setActiveTemplate] = useState(0);
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [changeTemplateOpen, setChangeTemplateOpen] = useState(false);
  // "Tukar posisi": the slot whose photo is being moved; the next slot tapped swaps with it.
  const [swapFrom, setSwapFrom] = useState<number | null>(null);
  const [filledSlots, setFilledSlots] = useState<{
    [templateIndex: number]: { [slotNumber: number]: string };
  }>({});
  const [photoGallery, setPhotoGallery] = useState<
    { thumb: string; full: string }[]
  >([]);
  const [flippedImages, setFlippedImages] = useState<
    Record<string, { thumb: string; full: string }>
  >({});
  const displayPhotos = useMemo(() => {
    return photoGallery.map((photo) => flippedImages[photo.full] || photo);
  }, [photoGallery, flippedImages]);
  const [printing, setPrinting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [printed, setPrinted] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);
  // Files saved but not printed (no printer profile / printer offline): staff print them later.
  const [printPending, setPrintPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [previewPhotoOpen, setPreviewPhotoOpen] = useState(false);
  const [previewPhotoIndex, setPreviewPhotoIndex] = useState<number>(0);
  const [isFlippedX, setIsFlippedX] = useState(false);
  const [isFlippedY, setIsFlippedY] = useState(false);
  const [countdown, setCountdown] = useState(5);
  const [activeFilters, setActiveFilters] = useState<{
    [templateIndex: number]: string;
  }>({});
  const timerDuration = location.state?.timerDuration ?? 20 * 60;
  const timer = useCountdownTimer(timerDuration);
  // Extra prints from the add-ons page (see TemplateSelection): the main session's timer does not
  // apply, otherwise an expired session pops "time's up" the moment the customer arrives here.
  const isAddonFlow = !!location.state?.returnState;
  const navigatedRef = useRef(false);
  // Guided "Susun Foto" tour, once per customer session (arrangeTourSteps.js).
  const [tourStep, setTourStep] = useState<number>(() => {
    try {
      return sessionStorage.getItem(ARRANGE_TOUR_DONE_KEY) ? ARRANGE_TOUR_STEPS.length : 0;
    } catch {
      return 0;
    }
  });
  // The tour starts with a pop-up that offers it (ArrangeTourIntro); the spotlight comes after "Mulai".
  const [tourIntro, setTourIntro] = useState(true);
  const [tourAdjusted, setTourAdjusted] = useState(false);
  const [tourPreviewed, setTourPreviewed] = useState(false);
  const [tourPrintPreviewed, setTourPrintPreviewed] = useState(false);
  // Print Preview takes a moment to render: the tour waits (hidden) until it is on screen.
  const [tourAwaitPreview, setTourAwaitPreview] = useState(false);
  const [timerDismissed, setTimerDismissed] = useState(false);
  const [preloadStatus, setPreloadStatus] = useState<PreloadProgress>({ loaded: 0, total: 0, isDone: false });

  useEffect(() => {
    timer.start();
  }, []);

  // Helper untuk get filter aktif per template
  const activeFilter = activeFilters[activeTemplate] ?? "none";
  const setActiveFilter = (filterId: string) => {
    setActiveFilters((prev) => ({ ...prev, [activeTemplate]: filterId }));
  };

  useEffect(() => {
    const unsubscribeProgress = subscribeToProgress((progress) => {
      setPreloadStatus(progress);
    });

    const updateFromCache = () => {
      const cached = sessionStorage.getItem("gallery");
      if (cached) {
        setPhotoGallery((prev) => {
          const parsed = JSON.parse(cached);
          
          // Only update if parsed and prev have different lengths or if non-base64 URLs changed
          const isDifferent =
            prev.length !== parsed.length ||
            parsed.some((photo: any, idx: number) => {
              const prevPhoto = prev[idx];
              if (prevPhoto && prevPhoto.full.startsWith("data:")) {
                // If it was flipped locally, preserve it
                return false;
              }
              return !prevPhoto || prevPhoto.full !== photo.full;
            });

          if (isDifferent) {
            return parsed;
          }
          return prev;
        });
      }
    };

    updateFromCache();
    preloadGallery(400).then(updateFromCache);

    const interval = setInterval(() => {
      preloadGallery(400).then(updateFromCache);
    }, 3000);

    return () => {
      unsubscribeProgress();
      clearInterval(interval);
    };
  }, []);

  const activeLayout = templates[activeTemplate]?.layout || "4";
  const totalSlots = slotCountOf(templates[activeTemplate] ?? { layout: activeLayout });

  // A swap in progress belongs to the print on screen.
  useEffect(() => {
    setSwapFrom(null);
  }, [activeTemplate]);

  /**
   * "Ganti Template" for the print on screen: the other prints are untouched, the photos already
   * placed move to the new template in order (zoom/position reset: the slots have a new shape).
   */
  const changeTemplate = (entry: TemplateEntry) => {
    const index = activeTemplate;
    const next = toArrangeTemplate(entry) as Template;
    const { slots, dropped } = refitSlots(filledSlots[index], slotCountOf(next));
    setTemplates((prev) => prev.map((tpl, i) => (i === index ? next : tpl)));
    setFilledSlots((prev) => ({ ...prev, [index]: slots }));
    setSlotTransforms((prev) => ({ ...prev, [index]: {} }));
    setSwapFrom(null);
    setSelectedPhoto(null);
    setChangeTemplateOpen(false);
    if (dropped.length > 0) {
      notify.info(t("photoArrange.changeTemplate.dropped", { count: dropped.length }));
    }
  };

  /** Second tap of "Tukar posisi": swap the photos (and their zoom/position) of the two slots. */
  const swapWith = (slotNumber: number) => {
    const from = swapFrom;
    setSwapFrom(null);
    if (from === null || from === slotNumber) return;
    setFilledSlots((prev) => ({ ...prev, [activeTemplate]: swapSlots(prev[activeTemplate], from, slotNumber) }));
    setSlotTransforms((prev) => ({ ...prev, [activeTemplate]: swapSlots(prev[activeTemplate], from, slotNumber) }));
  };

  const preloadImage = (src: string) => {
    const img = new Image();
    img.src = src;
  };

  const navigateBackToAddons = () => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;

    const base = location.state?.returnState ?? {};

    if (isAddonFlow) {
      // Alur addon 4R — kembalikan ke add-ons dengan returnState
      navigate("/add-ons", {
        state: {
          ...base,
          print4rCount: (base.print4rCount ?? 0) + templates.length,
          miscAddons: [
            ...(base.miscAddons ?? []),
            { name: "Cetak Foto 4R", qty: templates.length, productId: "4r-print", kind: "addon" },
          ],
        },
      });
    } else {
      const mainState = {
        ...location.state,
        peopleCount,
        joinedBonus,
        coupleMode,
        totalPrint,
        templates: templates.map((tpl) => ({ layout: tpl.layout })),
        orders: [],
        a4Count: 0,
        miscAddons: location.state?.miscAddons ?? [],
      };

      // Check theme flow toggles
      const nothingForSale = !pricing.addons?.some((a) => a.enabled !== false);
      if (themeConfig && (themeConfig.enableAddonsStep === false || nothingForSale)) {
        if (themeConfig.enableStoryQuestion === false || themeConfig.freeEventMode) {
          // The WhatsApp step (Alur Softcopy) when it is on, else the receipt.
          void nextAfterSoftcopyChoice().then((next) => navigate(next, {
            state: {
              ...mainState,
              makeStory: true,
              customerName: themeConfig.freeEventMode ? (themeConfig.studioName || "Event Guest") : "",
              instagramUsernames: [],
              extraCharge: 0,
            },
          }));
        } else {
          navigate("/story-question", {
            state: mainState,
          });
        }
        return;
      }

      // Alur normal — kirim ke add-ons
      navigate("/add-ons", {
        state: mainState,
      });
    }
  };

  useEffect(() => {
    if (!successOpen) return;

    navigatedRef.current = false;
    setCountdown(5);
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setSuccessOpen(false);
          navigateBackToAddons();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [successOpen]);

  const handlePhotoClick = (photo: { thumb: string; full: string }) => {
    preloadImage(photo.full);
    const currentSlots = filledSlots[activeTemplate] || {};
    const emptySlot = Array.from({ length: totalSlots }, (_, i) => i + 1).find(
      (slotNum) => !currentSlots[slotNum],
    );
    if (emptySlot !== undefined) {
      setFilledSlots((prev) => ({
        ...prev,
        [activeTemplate]: {
          ...(prev[activeTemplate] || {}),
          [emptySlot]: photo.full,
        },
      }));
      setSelectedPhoto(null);
    } else {
      setSelectedPhoto((prev) => (prev === photo.full ? null : photo.full));
    }
  };

  const handleSlotClick = (slotNumber: number) => {
    if (!selectedPhoto) return;
    setFilledSlots((prev) => ({
      ...prev,
      [activeTemplate]: {
        ...(prev[activeTemplate] || {}),
        [slotNumber]: selectedPhoto,
      },
    }));
    setSelectedPhoto(null);
  };

  const slotRef = useRef<HTMLDivElement>(null);

  // Simpan ukuran slot per templateIndex
  const [uiSlotSizes, setUiSlotSizes] = useState<{
    [templateIndex: number]: { w: number; h: number };
  }>({});
  // Ukur slot setiap kali layout atau template aktif berubah
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (slotRef.current) {
        const w = slotRef.current.offsetWidth;
        const h = slotRef.current.offsetHeight;
        setUiSlotSizes((prev) => ({
          ...prev,
          [activeTemplate]: { w, h },
        }));
      }
    }, 100);
    return () => clearTimeout(timeout);
    // templates[activeTemplate]: a changed template may keep the layout but not the slot shape.
  }, [activeTemplate, activeLayout, filledSlots, templates[activeTemplate]]);
  const handleDragStart = (e: React.DragEvent, photoUrl: string) => {
    e.dataTransfer.setData("photoUrl", photoUrl);
  };

  const handleDrop = (e: React.DragEvent, slotNumber: number) => {
    e.preventDefault();
    const photoUrl = e.dataTransfer.getData("photoUrl");
    if (!photoUrl) return;
    setFilledSlots((prev) => ({
      ...prev,
      [activeTemplate]: {
        ...(prev[activeTemplate] || {}),
        [slotNumber]: photoUrl,
      },
    }));
  };

  const allowDrop = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const [slotTransforms, setSlotTransforms] = useState<{
    [templateIndex: number]: {
      [slotNumber: number]: { scale: number; x: number; y: number };
    };
  }>({});

  const updateTransform = (
    templateIndex: number,
    slotNumber: number,
    scale: number,
    x: number,
    y: number,
  ) => {
    setSlotTransforms((prev) => ({
      ...prev,
      [templateIndex]: {
        ...(prev[templateIndex] || {}),
        [slotNumber]: { scale, x, y },
      },
    }));
  };

  const getTemplateCopies = (index: number): number => {
    if (!coupleMode) {
      // Mode Beda-beda:
      if (!joinedBonus) return 1;
      if (peopleCount <= 3) {
        // <= 3 orang: masing-masing orang dapat 1 template reguler & 1 template bonus sendiri (1 lembar tiap template)
        return 1;
      } else {
        // > 3 orang: template reguler (index 0 s/d peopleCount-1) dicetak 1 lembar untuk tiap orang,
        // sedangkan 1 template bonus bersama (index peopleCount) dicetak SEBANYAK peopleCount lembar!
        return index < peopleCount ? 1 : peopleCount;
      }
    }

    // Mode Sama-an (coupleMode === true):
    if (!joinedBonus) {
      // Tanpa bonus: 1 template dipakai bersama, dicetak sebanyak jumlah orang
      return peopleCount;
    }
    // Dengan bonus:
    // Template utama (index 0) dicetak sebanyak peopleCount lembar
    // Template bonus (index 1) dicetak sebanyak peopleCount lembar
    return peopleCount;
  };

  const handlePrint = async () => {
    try {
      setPrinting(true);
      let allSent = true;
      for (let i = 0; i < templates.length; i++) {
        const slotSize = uiSlotSizes[i] || { w: 0, h: 0 };

        // Tentukan label berdasarkan index
        const isBonus = joinedBonus && i >= regularCount;
        const labelIndex = isBonus ? i - regularCount + 1 : i + 1;
        const printLabel = isBonus
          ? `bonus-${labelIndex}`
          : `cetak-${labelIndex}`;
        // console.log("PRINTING TEMPLATE", i, "LABEL:", printLabel);

        const copies = getTemplateCopies(i);

        const sent = await printOrKeep(() => generatePrint(filledSlots[i], {
          layout: templates[i].layout,
          background: templates[i].background,
          frameOverlay: templates[i].overlay,
          watermark: studioName,
          transforms: slotTransforms[i],
          uiSlotW: slotSize.w,
          uiSlotH: slotSize.h,
          filter:
            FILTERS.find((f) => f.id === (activeFilters[i] ?? "none"))?.style ||
            "",
          printLabel,
          customSlots: templates[i].customSlots ?? undefined,
          copies,
        }));
        if (!sent) allSent = false;
      }
      // Printer not set up or offline: the pop-up told the customer; once it is closed the session goes on.
      if (!allSent) await waitForPrintNoticeClosed();
      setPrintPending(!allSent);
      setPrinted(true);
      setSuccessOpen(true);
    } catch (err) {
      console.error("PRINT ERROR:", err);
      notifyPrintError(err);
    } finally {
      setPrinting(false);
    }
  };

  const handlePreviewPrint = async () => {
    try {
      const slotSize = uiSlotSizes[activeTemplate] || { w: 0, h: 0 };
      const url = await generatePrint(filledSlots[activeTemplate], {
        layout: templates[activeTemplate].layout,
        background: templates[activeTemplate].background,
        frameOverlay: templates[activeTemplate].overlay,
        watermark: studioName,
        preview: true,
        transforms: slotTransforms[activeTemplate],
        uiSlotW: slotSize.w,
        uiSlotH: slotSize.h,
        filter:
          FILTERS.find(
            (f) => f.id === (activeFilters[activeTemplate] ?? "none"),
          )?.style || "",
        customSlots: templates[activeTemplate].customSlots ?? undefined,
      });
      if (url) {
        setPreviewUrl(url);
        setPreviewOpen(true);
        // Only now does the tour move on; its next card shows after the preview is closed.
        if (tourOpen) setTourPrintPreviewed(true);
      }
    } catch (err) {
      console.error("PREVIEW ERROR:", err);
      notify.error("Preview gagal dibuat", "Coba tekan Preview sekali lagi. Kalau masih gagal, panggil staf ya kak.");
    } finally {
      setTourAwaitPreview(false);
    }
  };

  const tourOpen = tourStep < ARRANGE_TOUR_STEPS.length;
  const tourFilled = Object.keys(filledSlots[activeTemplate] || {}).length;
  const tourState = {
    filledCount: tourFilled,
    slotCount: totalSlots,
    adjusted: tourAdjusted,
    previewed: tourPreviewed,
    printPreviewed: tourPrintPreviewed,
  };
  const tourStepId = tourOpen ? ARRANGE_TOUR_STEPS[tourStep]?.id : null;
  useEffect(() => {
    setTourStep((step) => tourStepFor(step, tourState));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourFilled, totalSlots, tourAdjusted, tourPreviewed, tourPrintPreviewed]);
  useEffect(() => {
    if (tourOpen) return;
    try {
      sessionStorage.setItem(ARRANGE_TOUR_DONE_KEY, "1");
    } catch {
      // private mode: the tour may show again on this screen
    }
  }, [tourOpen]);
  const endTour = () => setTourStep(ARRANGE_TOUR_STEPS.length);
  const lockGallery = tourOpen && galleryLocked(tourStep, tourIntro);
  const firstFilledSlot = Math.min(...Object.keys(filledSlots[activeTemplate] || {}).map(Number));

  const isTemplateFull = (index: number) =>
    Boolean(templates[index]) && Object.keys(filledSlots[index] || {}).length === slotCountOf(templates[index]);
  const canConfirm = templates.every((_, templateIndex) => isTemplateFull(templateIndex));
  // Per print: Preview and "Lanjut ke Cetak 2" work as soon as the print on screen is full.
  const currentFull = isTemplateFull(activeTemplate);
  const nextIncomplete = canConfirm
    ? -1
    : ([
        ...templates.map((_, i) => i).slice(activeTemplate + 1),
        ...templates.map((_, i) => i).slice(0, activeTemplate),
      ].find((i) => !isTemplateFull(i)) ?? -1);
  const templateLabel = (index: number) =>
    joinedBonus && index >= regularCount ? `Bonus ${index - regularCount + 1}` : `Cetak ${index + 1}`;

  // Helper render slot isi — sama untuk semua layout
  const renderSlotContent = (slotNum: number) => {
    const slotSize = uiSlotSizes[activeTemplate];
    if (filledSlots[activeTemplate]?.[slotNum]) {
      return (
        <div
          key={`${activeTemplate}-${slotNum}`}
          data-tour={slotNum === firstFilledSlot ? "arrange-filled-slot" : undefined}
          className="relative w-full h-full group"
        >
          <SlotImage
            key={`slot-${activeTemplate}-${slotNum}-${uiSlotSizes[activeTemplate]?.w ?? 0}`}
            src={filledSlots[activeTemplate][slotNum]}
            slotW={slotSize?.w ?? 243}
            slotH={slotSize?.h ?? 328}
            transform={
              slotTransforms[activeTemplate]?.[slotNum] ?? {
                scale: 1,
                x: 0,
                y: 0,
              }
            }
            onTransformChange={(t) =>
              updateTransform(activeTemplate, slotNum, t.scale, t.x, t.y)
            }
            filter={FILTERS.find((f) => f.id === activeFilter)?.style || ""}
            onUserAdjust={tourOpen && !tourAdjusted ? () => setTourAdjusted(true) : undefined}
          />
          <button data-kiosk-ui="control" data-slot-action data-kiosk-tone="danger"
            className="absolute top-1 right-1 z-50 bg-red-500 hover:bg-red-600 text-white rounded-full w-7 h-7 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity border-2 border-white shadow-lg cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              setFilledSlots((prev) => {
                const updated = { ...(prev[activeTemplate] || {}) };
                delete updated[slotNum];
                return { ...prev, [activeTemplate]: updated };
              });
              setSlotTransforms((prev) => {
                const updated = { ...(prev[activeTemplate] || {}) };
                delete updated[slotNum];
                return { ...prev, [activeTemplate]: updated };
              });
            }}
          >
            ✕
          </button>
          {totalSlots > 1 && swapFrom === null && (
            <button data-kiosk-ui="control" data-slot-action
              aria-label={t("photoArrange.swap.button")}
              title={t("photoArrange.swap.button")}
              className="absolute top-1 left-1 z-50 bg-black hover:bg-gray-800 text-white rounded-full w-8 h-8 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity border-2 border-white shadow-lg cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedPhoto(null);
                setSwapFrom(slotNum);
              }}
            >
              <ArrowLeftRight size={16} strokeWidth={3} />
            </button>
          )}
          {renderSwapOverlay(slotNum)}
        </div>
      );
    }
    return (
      <div className="relative h-full bg-gray-100 flex flex-col items-center justify-center text-gray-400">
        <div className="text-8xl font-bold mb-2">{slotNum}</div>
        <p className="text-xl font-bold">
          {t(selectedPhoto ? "photoArrange.slotPlace" : "photoArrange.slotEmpty")}
        </p>
        {renderSwapOverlay(slotNum)}
      </div>
    );
  };

  // While "Tukar posisi" is on, every slot of the print takes the next tap: the slot the swap
  // started from cancels it, any other slot (filled or empty) swaps with it.
  const renderSwapOverlay = (slotNum: number) => {
    if (swapFrom === null) return null;
    const isSource = slotNum === swapFrom;
    return (
      <div
        role="button"
        data-kiosk-ui="control"
        data-swap={isSource ? "source" : "target"}
        onClick={(e) => {
          e.stopPropagation();
          swapWith(slotNum);
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className={`absolute inset-0 z-[60] flex items-center justify-center cursor-pointer ${
          isSource ? "ring-8 ring-inset ring-yellow-400 bg-yellow-300/20" : "bg-black/35 hover:bg-black/20"
        }`}
      >
        <span className={`flex items-center gap-1 px-2 py-1 rounded-full border-2 border-black text-sm font-black shadow-[2px_2px_0px_0px_#000] ${
          isSource ? "bg-white text-black" : "bg-yellow-300 text-black"
        }`}>
          {isSource ? "✕ " + t("photoArrange.swap.cancel") : <><ArrowLeftRight size={14} strokeWidth={3} /> {t("photoArrange.swap.here")}</>}
        </span>
      </div>
    );
  };

  return (
    <div className="kiosk-screen h-[100dvh] overflow-hidden bg-gray-100 flex flex-col">
      {!isAddonFlow && (
        <TimerBar
          minutes={timer.minutes}
          seconds={timer.seconds}
          timeLeft={timer.timeLeft}
        />
      )}

      {timer.isExpired && !timerDismissed && !isAddonFlow && (
        <TimerExpiredModal
          onContinue={() => {
            setTimerDismissed(true);
            setConfirmOpen(true);
          }}
        />
      )}
      <Navigation currentStep={4} totalSteps={5} />

      <div className="pt-32 px-8 flex-1 overflow-hidden">
        <div className="w-full mx-auto h-full flex flex-col">
          <div className="my-5">
            <h1 className="text-6xl font-bold mb-4 text-center">
              {t("photoArrange.title")}
            </h1>
            <p className="text-2xl text-center mb-8 text-gray-700">
              {t("photoArrange.subtitle")}
            </p>
          </div>

          <div className="grid grid-cols-12 gap-8 flex-1 overflow-hidden mb-5">
            {/* LEFT SIDE - Photo Gallery */}
            <div className="col-span-8 h-full">
              <BrutalistCard data-kiosk-ui="surface" data-tour="arrange-gallery" className="p-6">
                <div className="flex justify-between items-center gap-4 mb-6">
                  <h2 className="text-3xl font-bold">
                    {t("photoArrange.gallery")}
                  </h2>
                  <div className="flex items-center gap-3">
                    {!preloadStatus.isDone && preloadStatus.total > 0 && (
                      <span data-kiosk-ui="badge" className="bg-yellow-300 border-4 border-black px-4 py-2 font-bold text-lg shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] animate-pulse">
                        ⏳ Memuat foto ({preloadStatus.loaded}/{preloadStatus.total})...
                      </span>
                    )}
                    {/* Ganti Template / Tukar posisi live here, not in the cramped Layout Template panel. */}
                    {!printed && (
                      swapFrom !== null ? (
                        <div data-kiosk-ui="badge" className="flex items-center gap-3 bg-yellow-300 border-4 border-black rounded-xl px-4 py-2">
                          <ArrowLeftRight size={22} strokeWidth={3} className="shrink-0" />
                          <p className="font-bold text-lg leading-tight">{t("photoArrange.swap.hint")}</p>
                          <button data-kiosk-ui="control"
                            onClick={() => setSwapFrom(null)}
                            className="shrink-0 bg-white border-2 border-black rounded-lg px-3 py-1 font-bold cursor-pointer hover:bg-gray-100"
                          >
                            {t("photoArrange.swap.cancel")}
                          </button>
                        </div>
                      ) : (
                        <BrutalistButton
                          onClick={() => setChangeTemplateOpen(true)}
                          disabled={printing || !templates[activeTemplate]}
                          size="sm"
                          variant="outline"
                          className="inline-flex items-center gap-2 whitespace-nowrap"
                        >
                          <RefreshCw size={18} /> {t("photoArrange.changeTemplate.button", { label: templateLabel(activeTemplate) })}
                        </BrutalistButton>
                      )
                    )}
                  </div>
                </div>
                <div className={`grid grid-cols-5 gap-4 max-h-[995px] pr-2 ${lockGallery ? "overflow-hidden touch-none" : "overflow-y-auto"}`}>
                  {displayPhotos.length === 0 ? (
                    Array.from({ length: 10 }).map((_, idx) => (
                      <div data-kiosk-ui="surface"
                        key={idx}
                        className="relative aspect-square bg-gray-200 animate-pulse border-4 border-black rounded-xl overflow-hidden flex items-center justify-center min-h-[150px]"
                      >
                        <div className="w-8 h-8 border-4 border-black border-t-transparent rounded-full animate-spin"></div>
                      </div>
                    ))
                  ) : (
                    displayPhotos.map((photo, index) => (
                      <BrutalistCard data-kiosk-ui="surface"
                        key={index}
                        draggable
                        onDragStart={(e) => handleDragStart(e, photo.full)}
                        onClick={() => handlePhotoClick(photo)}
                        className="relative p-0 overflow-hidden cursor-pointer group"
                      >
                        <ImageWithFallback
                          src={photo.thumb}
                          alt={`Photo ${index + 1}`}
                          decoding="async"
                          className="w-full h-full object-cover"
                          style={{ imageRendering: "auto" }}
                        />
                        <button
                          // During the tour's "preview" step this button is the thing to press: the
                          // spotlight sits on it, and it is big and yellow like the spotlight. Inline
                          // colours, so no kiosk theme turns it back into a plain control.
                          data-kiosk-ui={tourStepId === "preview" && index === 0 ? undefined : "control"}
                          data-tour={index === 0 ? "arrange-preview-button" : undefined}
                          className={
                            tourStepId === "preview" && index === 0
                              ? "absolute top-2 right-2 z-50 inline-flex items-center gap-2 rounded-xl border-4 border-black px-6 py-3 text-xl font-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] cursor-pointer"
                              : "absolute top-2 right-2 z-50 bg-white text-black text-base font-bold px-5 py-2 rounded-lg border-2 border-black opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black hover:text-white cursor-pointer"
                          }
                          style={tourStepId === "preview" && index === 0 ? { backgroundColor: "#fde047", color: "#000000" } : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTourPreviewed(true);
                            setPreviewPhotoIndex(index);
                            setPreviewPhotoUrl(photoGallery[index]?.full || photo.full);
                            setIsFlippedX(false);
                            setIsFlippedY(false);
                            setPreviewPhotoOpen(true);
                          }}
                        >
                          {tourStepId === "preview" && index === 0 && <Eye size={22} strokeWidth={3} aria-hidden="true" />}
                          Preview
                        </button>
                      </BrutalistCard>
                    ))
                  )}
                </div>
              </BrutalistCard>
            </div>

            {/* RIGHT SIDE - Template Preview with Slots */}
            <BrutalistCard data-kiosk-ui="surface" className="col-span-3 pb-5 flex flex-col overflow-hidden h-[77dvh]">
              <div className="px-6">
                <h2 className="text-3xl font-bold my-2">
                  {t("photoArrange.templateLayout")}
                </h2>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {templates.map((_, index) => {
                    const isBonus = joinedBonus && index >= regularCount;
                    const bonusIndex = index - regularCount + 1;
                    const isActive = activeTemplate === index;
                    const copies = getTemplateCopies(index);
                    const bonusLabel =
                      isBonus && copies > 1
                        ? `🎁 Bonus (${copies}x Print)`
                        : `🎁 Bonus ${bonusIndex}`;
                    const regularLabel =
                      !isBonus && copies > 1
                        ? `Cetak ${index + 1} (${copies}x Print)`
                        : `Cetak ${index + 1}`;
                    return (
                      <ButtonTemplate data-kiosk-selected={isActive} data-kiosk-ui="control"
                        key={index}
                        onClick={() => setActiveTemplate(index)}
                        className={`text-lg px-4 py-2 whitespace-nowrap border-4 border-black transition-all cursor-pointer
        ${
          isActive
            ? isBonus
              ? "bg-yellow-300 text-black border-8 border-yellow-400"
              : "bg-black text-white border-8"
            : isBonus
              ? "bg-yellow-100 !text-black border-yellow-400 hover:bg-yellow-300"
              : "bg-transparent !text-black hover:bg-black hover:!text-white"
        }`}
                      >
                        {isBonus ? bonusLabel : regularLabel}
                      </ButtonTemplate>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto mt-8">
                <div className="px-6 mt-2">
                  <div data-tour="arrange-template" className="relative aspect-[2/3] w-full max-w-xl rounded-2xl border-4 border-black overflow-hidden">
                    {/* TEMPLATE BACKGROUND */}
                    <img
                      src={templates[activeTemplate]?.background}
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />

                    {/* SLOT AREA */}

                    {/* ── Layout 1 ── */}
                    {activeLayout === "1" && (
                      <div
                        className="absolute inset-0 z-10"
                        style={{
                          paddingTop: `${(41 / 1600) * 100}%`,
                          paddingBottom: `${((1600 - 41 - 1320) / 1600) * 100}%`,
                          paddingLeft: `${(36 / 1066) * 100}%`,
                          paddingRight: `${(36 / 1066) * 100}%`,
                        }}
                      >
                        <div
                          className="w-full"
                          style={{ aspectRatio: "994/1320" }}
                          ref={slotRef}
                        >
                          <BrutalistCard
                            onClick={() => handleSlotClick(1)}
                            onDrop={(e) => handleDrop(e, 1)}
                            onDragOver={allowDrop}
                            className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 ${
                              selectedPhoto ? "cursor-pointer" : ""
                            }`}
                          >
                            {renderSlotContent(1)}
                          </BrutalistCard>
                        </div>
                      </div>
                    )}

                    {/* ── Layout 4 ── */}
                    {activeLayout === "4" && (
                      <div
                        className="absolute inset-0 z-10"
                        style={{
                          paddingTop: `${(41 / 1600) * 100}%`,
                          paddingBottom: `${((1600 - 41 - 652 * 2 - 26) / 1600) * 100}%`,
                          paddingLeft: `${(36 / 1066) * 100}%`,
                          paddingRight: `${(36 / 1066) * 100}%`,
                        }}
                      >
                        <div
                          className="grid grid-cols-2"
                          style={{
                            gap: `${(26 / 1600) * 100}% ${(26 / 1066) * 100}%`,
                          }}
                        >
                          {Array.from({ length: 4 }, (_, i) => i + 1).map(
                            (slotNum) => (
                              <div
                                key={slotNum}
                                ref={slotNum === 1 ? slotRef : undefined}
                                className="w-full"
                                style={{ aspectRatio: "484/652" }}
                              >
                                <BrutalistCard
                                  onClick={() => handleSlotClick(slotNum)}
                                  onDrop={(e) => handleDrop(e, slotNum)}
                                  onDragOver={allowDrop}
                                  className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 ${
                                    selectedPhoto ? "cursor-pointer" : ""
                                  }`}
                                >
                                  {renderSlotContent(slotNum)}
                                </BrutalistCard>
                              </div>
                            ),
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Layout 2 ── */}
                    {activeLayout === "2" && (
                      <div
                        className="absolute inset-0 z-10"
                        style={{
                          paddingTop: `${(41 / 1600) * 100}%`,
                          paddingBottom: `${((1600 - 41 - 652 * 2 - 26) / 1600) * 100}%`,
                          paddingLeft: `${(36 / 1066) * 100}%`,
                          paddingRight: `${(36 / 1066) * 100}%`,
                        }}
                      >
                        <div
                          className="grid grid-cols-1"
                          style={{
                            gap: `${(26 / 1600) * 100}%`,
                          }}
                        >
                          {[1, 2].map((slotNum) => (
                            <div
                              key={slotNum}
                              ref={slotNum === 1 ? slotRef : undefined}
                              className="w-full"
                              style={{ aspectRatio: "994/652" }}
                            >
                              <BrutalistCard
                                onClick={() => handleSlotClick(slotNum)}
                                onDrop={(e) => handleDrop(e, slotNum)}
                                onDragOver={allowDrop}
                                className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 ${
                                  selectedPhoto ? "cursor-pointer" : ""
                                }`}
                              >
                                {renderSlotContent(slotNum)}
                              </BrutalistCard>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* ── Layout 6: 2 kolom × 3 baris (absolute positioning) ── */}
                    {activeLayout === "6" && (
                      <div className="absolute inset-0 z-10">
                        {Array.from({ length: 6 }, (_, i) => i + 1).map(
                          (slotNum) => {
                            const row = Math.floor((slotNum - 1) / 2); // 0, 1, 2
                            const col = (slotNum - 1) % 2; // 0, 1

                            const colXs = [L6_X0, L6_X1];
                            const leftPct = (colXs[col] / L6_PRINT_W) * 100;
                            const topPct =
                              ((L6_Y0 + row * (L6_SLOT_H + L6_GAP_Y)) /
                                L6_PRINT_H) *
                              100;
                            const widthPct = (L6_SLOT_W / L6_PRINT_W) * 100;
                            const heightPct = (L6_SLOT_H / L6_PRINT_H) * 100;

                            return (
                              <div
                                key={slotNum}
                                ref={slotNum === 1 ? slotRef : undefined}
                                className="absolute"
                                style={{
                                  left: `${leftPct}%`,
                                  top: `${topPct}%`,
                                  width: `${widthPct}%`,
                                  height: `${heightPct}%`,
                                }}
                              >
                                <BrutalistCard
                                  onClick={() => handleSlotClick(slotNum)}
                                  onDrop={(e) => handleDrop(e, slotNum)}
                                  onDragOver={allowDrop}
                                  className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !border-transparent !rounded-none ${
                                    selectedPhoto ? "cursor-pointer" : ""
                                  }`}
                                >
                                  {renderSlotContent(slotNum)}
                                </BrutalistCard>
                              </div>
                            );
                          },
                        )}
                      </div>
                    )}

                    {/* ── Layout 8: 2 kolom × 4 baris ── */}
                    {activeLayout === "8" && (
                      <div className="absolute inset-0 z-10">
                        {Array.from({ length: 8 }, (_, i) => i + 1).map(
                          (slotNum) => {
                            const row = Math.floor((slotNum - 1) / 2); // 0,1,2,3
                            const col = (slotNum - 1) % 2; // 0,1

                            const colXs = [L8_X0, L8_X1];
                            const leftPct = (colXs[col] / L8_PRINT_W) * 100;
                            const topPct =
                              ((L8_Y0 + row * (L8_SLOT_H + L8_GAP_Y)) /
                                L8_PRINT_H) *
                              100;
                            const widthPct = (L8_SLOT_W / L8_PRINT_W) * 100;
                            const heightPct = (L8_SLOT_H / L8_PRINT_H) * 100;

                            return (
                              <div
                                key={slotNum}
                                ref={slotNum === 1 ? slotRef : undefined}
                                className="absolute"
                                style={{
                                  left: `${leftPct}%`,
                                  top: `${topPct}%`,
                                  width: `${widthPct}%`,
                                  height: `${heightPct}%`,
                                }}
                              >
                                <BrutalistCard
                                  onClick={() => handleSlotClick(slotNum)}
                                  onDrop={(e) => handleDrop(e, slotNum)}
                                  onDragOver={allowDrop}
                                  className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !border-transparent !rounded-none ${
                                    selectedPhoto ? "cursor-pointer" : ""
                                  }`}
                                >
                                  {renderSlotContent(slotNum)}
                                </BrutalistCard>
                              </div>
                            );
                          },
                        )}
                      </div>
                    )}

                    {/* ── Layout Newspaper: 1 slot landscape ── */}
                    {activeLayout === "newspaper" && (
                      <div
                        className="absolute z-10"
                        ref={slotRef}
                        style={{
                          left: `${(82 / 2400) * 100}%`,
                          top: `${(874 / 3600) * 100}%`,
                          width: `${(2238 / 2400) * 100}%`,
                          height: `${(1136 / 3600) * 100}%`,
                        }}
                      >
                        <BrutalistCard
                          onClick={() => handleSlotClick(1)}
                          onDrop={(e) => handleDrop(e, 1)}
                          onDragOver={allowDrop}
                          className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${
                            selectedPhoto ? "cursor-pointer" : ""
                          }`}
                        >
                          {renderSlotContent(1)}
                        </BrutalistCard>
                      </div>
                    )}

                    {activeLayout === "wannabeyours" && (
                      <div
                        className="absolute z-10"
                        ref={slotRef}
                        style={{
                          left: `${((426 * 2) / 2400) * 100}%`,
                          top: `${((425 * 2) / 3600) * 100}%`,
                          width: `${(1508 / 2400) * 100}%`,
                          height: `${(1520 / 3600) * 100}%`,
                        }}
                      >
                        <BrutalistCard
                          onClick={() => handleSlotClick(1)}
                          onDrop={(e) => handleDrop(e, 1)}
                          onDragOver={allowDrop}
                          className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${
                            selectedPhoto ? "cursor-pointer" : ""
                          }`}
                        >
                          {renderSlotContent(1)}
                        </BrutalistCard>
                      </div>
                    )}

                    {activeLayout === "300days" && (
                      <div
                        className="absolute z-10"
                        ref={slotRef}
                        style={{
                          left: `${((20 * 2) / 2400) * 100}%`,
                          top: `${((684 * 2) / 3600) * 100}%`,
                          width: `${((1160 * 2) / 2400) * 100}%`,
                          height: `${((488 * 2) / 3600) * 100}%`,
                        }}
                      >
                        <BrutalistCard
                          onClick={() => handleSlotClick(1)}
                          onDrop={(e) => handleDrop(e, 1)}
                          onDragOver={allowDrop}
                          className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${
                            selectedPhoto ? "cursor-pointer" : ""
                          }`}
                        >
                          {renderSlotContent(1)}
                        </BrutalistCard>
                      </div>
                    )}

                    {activeLayout === "aboutu-v2" && (
                      <>
                        {/* Slot 1 */}
                        <div
                          ref={slotRef}
                          className="absolute z-10"
                          style={{
                            left: `${(224 / 1200) * 100}%`,
                            top: `${(370 / 1800) * 100}%`,
                            width: `${(654.63 / 1200) * 100}%`,
                            height: `${(578.47 / 1800) * 100}%`,
                            transform: "rotate(-10.39deg)",
                            transformOrigin: "center center",
                            overflow: "hidden",
                          }}
                        >
                          <BrutalistCard
                            onClick={() => handleSlotClick(1)}
                            onDrop={(e) => handleDrop(e, 1)}
                            onDragOver={allowDrop}
                            className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${selectedPhoto ? "cursor-pointer" : ""}`}
                          >
                            {renderSlotContent(1)}
                          </BrutalistCard>
                        </div>

                        {/* Slot 2 */}
                        <div
                          className="absolute z-10"
                          style={{
                            left: `${(328 / 1200) * 100}%`,
                            top: `${(939 / 1800) * 100}%`,
                            width: `${(654.63 / 1200) * 100}%`,
                            height: `${(578.47 / 1800) * 100}%`,
                            transform: "rotate(-10.39deg)",
                            transformOrigin: "center center",
                            overflow: "hidden",
                          }}
                        >
                          <BrutalistCard
                            onClick={() => handleSlotClick(2)}
                            onDrop={(e) => handleDrop(e, 2)}
                            onDragOver={allowDrop}
                            className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${selectedPhoto ? "cursor-pointer" : ""}`}
                          >
                            {renderSlotContent(2)}
                          </BrutalistCard>
                        </div>
                      </>
                    )}
                    {/* ── Layout Custom: slot dari templates.json ── */}
                    {activeLayout === "custom" &&
                      templates[activeTemplate]?.customSlots?.map((slotDef) => (
                        <div
                          key={slotDef.slotNumber}
                          ref={slotDef.slotNumber === 1 ? slotRef : undefined}
                          className="absolute z-10"
                          style={{
                            left: `${(slotDef.x / 2400) * 100}%`,
                            top: `${(slotDef.y / 3600) * 100}%`,
                            width: `${(slotDef.width / 2400) * 100}%`,
                            height: `${(slotDef.height / 3600) * 100}%`,
                            transform:
                              slotDef.rotation !== 0
                                ? `rotate(${slotDef.rotation}deg)`
                                : undefined,
                            transformOrigin: "center center",
                            overflow: "hidden",
                            borderRadius:
                              (slotDef.borderRadius ?? 0) > 0
                                ? `${(((slotDef.borderRadius ?? 0) / slotDef.width) * 100).toFixed(1)}%`
                                : undefined,
                          }}
                        >
                          <BrutalistCard
                            onClick={() => handleSlotClick(slotDef.slotNumber)}
                            onDrop={(e) => handleDrop(e, slotDef.slotNumber)}
                            onDragOver={allowDrop}
                            className={`w-full h-full p-0 overflow-hidden shadow-none !border-0 !rounded-none ${selectedPhoto ? "cursor-pointer" : ""}`}
                          >
                            {renderSlotContent(slotDef.slotNumber)}
                          </BrutalistCard>
                        </div>
                      ))}

                    {/* TEMPLATE OVERLAY */}
                    {templates[activeTemplate]?.overlay && (
                      <img
                        src={templates[activeTemplate].overlay}
                        className="absolute inset-0 w-full h-full object-cover z-20 pointer-events-none"
                      />
                    )}
                  </div>

                  {/* The tour's last steps: Preview moves it on, the next button ends it. */}
                  <div className="mt-12 space-y-4">
                    <div className="flex gap-x-4 w-full">
                      <BrutalistButton
                        data-tour="arrange-print-preview"
                        onClickCapture={() => tourOpen && setTourAwaitPreview(true)}
                        onClick={handlePreviewPrint}
                        disabled={!currentFull}
                        size="sm"
                        variant="outline"
                        className="w-full"
                      >
                        {t("photoArrange.actions.previewPrint")}
                      </BrutalistButton>
                      <BrutalistButton
                        data-tour="arrange-next"
                        // Pressed during the tour: it ends, and the button does its usual job.
                        onClickCapture={() => tourOpen && endTour()}
                        onClick={
                          printed
                            ? () => navigateBackToAddons()
                            : canConfirm
                              ? () => setConfirmOpen(true)
                              : () => setActiveTemplate(nextIncomplete)
                        }
                        disabled={printing || (!printed && !canConfirm && (!currentFull || nextIncomplete < 0))}
                        size="sm"
                        className="w-full"
                      >
                        {printing
                          ? t("photoArrange.actions.generating")
                          : printed
                            ? t("photoArrange.actions.next")
                            : canConfirm
                              ? t("photoArrange.actions.finishPrint")
                              : currentFull
                                ? t("photoArrange.actions.nextPrint", { label: templateLabel(nextIncomplete) })
                                : t("photoArrange.actions.finishPrint")}
                      </BrutalistButton>
                    </div>
                  </div>
                </div>
              </div>
            </BrutalistCard>
            <div className="col-span-1 h-[77dvh] overflow-hidden">
              <BrutalistCard data-kiosk-ui="surface" className="p-4 h-full overflow-y-auto">
                <h2 className="text-xl font-bold mb-4">
                  {t("photoArrange.filter")}
                </h2>
                <div className="flex flex-col gap-3">
                  {FILTERS.map((filter) => (
                    <button data-kiosk-selected={activeFilter === filter.id} data-kiosk-ui="control"
                      key={filter.id}
                      onClick={() => setActiveFilter(filter.id)}
                      className={`w-full border-4 border-black rounded-xl overflow-hidden transition-all cursor-pointer ${
                        activeFilter === filter.id ? "border-8 scale-95" : ""
                      }`}
                    >
                      {/* Preview thumbnail pakai foto pertama di gallery */}
                      <div className="w-full aspect-square overflow-hidden">
                        {displayPhotos[0] ? (
                          <img
                            src={displayPhotos[0].thumb}
                            className="w-full h-full object-cover"
                            style={{ filter: filter.style }}
                          />
                        ) : (
                          <div className="w-full h-full bg-gray-200" />
                        )}
                      </div>
                      <div
                        className={`py-2 text-sm font-bold ${activeFilter === filter.id ? "bg-black text-white" : "bg-white text-black"}`}
                      >
                        {filter.name}
                      </div>
                    </button>
                  ))}
                </div>
              </BrutalistCard>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Preview Gambar dari Gallery */}
      {previewPhotoOpen && previewPhotoUrl && (
        <div
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50"
          onClick={() => {
            setPreviewPhotoOpen(false);
            setIsFlippedX(false);
            setIsFlippedY(false);
          }}
        >
          <div data-kiosk-ui="dialog"
            className="bg-white p-6 rounded-xl border-4 border-black max-w-3xl w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-3xl font-bold mb-4 text-center">
              Preview Gambar ({previewPhotoIndex + 1} / {photoGallery.length})
            </h2>

            <div className="relative flex items-center justify-center gap-4 my-2">
              {/* Previous Arrow Button */}
              <button data-kiosk-ui="control"
                disabled={previewPhotoIndex === 0}
                onClick={() => {
                  const newIndex = previewPhotoIndex - 1;
                  setPreviewPhotoIndex(newIndex);
                  setPreviewPhotoUrl(photoGallery[newIndex].full);
                  setIsFlippedX(false);
                  setIsFlippedY(false);
                }}
                className="w-12 h-12 flex items-center justify-center text-2xl font-bold border-4 border-black rounded-full bg-white text-black hover:bg-black hover:text-white transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shrink-0 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]"
              >
                ←
              </button>

              {/* Preview Image */}
              <div data-kiosk-ui="surface" className="overflow-hidden rounded-lg border-4 border-black aspect-[4/6] bg-black flex items-center justify-center max-h-[min(80vh,calc(100vh-380px))] flex-1">
                <img
                  src={previewPhotoUrl}
                  className="w-full h-full object-contain transition-transform duration-300"
                  style={{
                    transform: `scale(${isFlippedX ? -1 : 1}, ${isFlippedY ? -1 : 1})`,
                  }}
                />
              </div>

              {/* Next Arrow Button */}
              <button data-kiosk-ui="control"
                disabled={previewPhotoIndex === photoGallery.length - 1}
                onClick={() => {
                  const newIndex = previewPhotoIndex + 1;
                  setPreviewPhotoIndex(newIndex);
                  setPreviewPhotoUrl(photoGallery[newIndex].full);
                  setIsFlippedX(false);
                  setIsFlippedY(false);
                }}
                className="w-12 h-12 flex items-center justify-center text-2xl font-bold border-4 border-black rounded-full bg-white text-black hover:bg-black hover:text-white transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shrink-0 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]"
              >
                →
              </button>
            </div>

            {/* Flip Controls */}
            <div className="flex gap-4 mt-4">
              <BrutalistButton
                className="w-full"
                variant={isFlippedX ? "primary" : "outline"}
                onClick={() => setIsFlippedX((prev) => !prev)}
              >
                ↔ Flip Horizontal {isFlippedX ? "✓" : ""}
              </BrutalistButton>
              <BrutalistButton
                className="w-full"
                variant={isFlippedY ? "primary" : "outline"}
                onClick={() => setIsFlippedY((prev) => !prev)}
              >
                ↕ Flip Vertical {isFlippedY ? "✓" : ""}
              </BrutalistButton>
            </div>

            <div className="flex gap-4 mt-4">
              <BrutalistButton
                className="w-full"
                variant="outline"
                onClick={() => {
                  setPreviewPhotoOpen(false);
                  setIsFlippedX(false);
                  setIsFlippedY(false);
                }}
              >
                Tutup
              </BrutalistButton>
              <BrutalistButton
                className="w-full"
                onClick={async () => {
                  let finalUrl = previewPhotoUrl;
                  if (previewPhotoUrl) {
                    if (isFlippedX || isFlippedY) {
                      finalUrl = await createFlippedImage(
                        previewPhotoUrl,
                        isFlippedX,
                        isFlippedY,
                      );
                      const originalUrl = photoGallery[previewPhotoIndex]?.full || previewPhotoUrl;
                      setFlippedImages((prev) => ({
                        ...prev,
                        [originalUrl]: {
                          thumb: finalUrl,
                          full: finalUrl,
                        },
                      }));
                    } else {
                      const originalUrl = photoGallery[previewPhotoIndex]?.full || previewPhotoUrl;
                      setFlippedImages((prev) => {
                        const next = { ...prev };
                        delete next[originalUrl];
                        return next;
                      });
                    }
                  }
                  if (finalUrl) {
                    handlePhotoClick({
                      thumb: finalUrl,
                      full: finalUrl,
                    });
                  }
                  setPreviewPhotoOpen(false);
                  setIsFlippedX(false);
                  setIsFlippedY(false);
                }}
              >
                Pilih Foto Ini
              </BrutalistButton>
            </div>
          </div>
        </div>
      )}

      {previewOpen && previewUrl && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div data-kiosk-ui="dialog" className="bg-white p-6 rounded-xl border-4 border-black max-w-2xl w-full">
            <h2 className="text-3xl font-bold mb-4 text-center">
              {t("photoArrange.printPreview.title")}
            </h2>
            <img data-kiosk-ui="media"
              src={previewUrl}
              className="mx-auto max-h-[calc(100vh-300px)] w-auto max-w-full rounded-lg border-4 border-black"
            />
            <div className="flex gap-4 mt-6">
              <BrutalistButton
                className="w-full"
                onClick={() => setPreviewOpen(false)}
              >
                {t("photoArrange.printPreview.close")}
              </BrutalistButton>
            </div>
          </div>
        </div>
      )}

      {successOpen && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div data-kiosk-ui="dialog" className="bg-white p-6 rounded-xl border-4 border-black max-w-md w-full text-center">
            <div className="text-6xl mb-4">🎉</div>
            <h2 className="text-3xl font-bold mb-2">
              {t(printPending ? "photoArrange.success.savedTitle" : "photoArrange.success.title")}
            </h2>
            <p className="text-xl text-gray-600 mb-6">
              {t(printPending ? "photoArrange.success.savedDescription" : "photoArrange.success.description")}
            </p>

            {/* Countdown ring */}
            <div className="flex items-center justify-center mb-6">
              <div className="relative w-20 h-20">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                  <circle
                    cx="18"
                    cy="18"
                    r="15.9"
                    fill="none"
                    stroke="#e5e7eb"
                    strokeWidth="3"
                  />
                  <circle
                    cx="18"
                    cy="18"
                    r="15.9"
                    fill="none"
                    stroke="black"
                    strokeWidth="3"
                    strokeDasharray="100"
                    strokeDashoffset={100 - (countdown / 5) * 100}
                    strokeLinecap="round"
                    style={{ transition: "stroke-dashoffset 1s linear" }}
                  />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center text-3xl font-bold">
                  {countdown}
                </div>
              </div>
            </div>

            <p className="text-lg text-gray-500 mb-4">
              {t("photoArrange.success.autoNext").replace(
                "{{count}}",
                countdown.toString(),
              )}
            </p>

            <BrutalistButton
              className="w-full"
              onClick={() => {
                setSuccessOpen(false);
                navigateBackToAddons();
              }}
            >
              Next →
            </BrutalistButton>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div data-kiosk-ui="dialog" className="bg-white p-6 rounded-xl border-4 border-black max-w-3xl w-full">
            <h2 className="text-3xl font-bold mb-2 text-center">
              {t("photoArrange.confirm.title")}
            </h2>
            <p className="text-xl text-gray-600 mb-6 text-center">
              {t("photoArrange.confirm.description")}
            </p>
            <div className="flex gap-4">
              <BrutalistButton
                className="w-full"
                variant="outline"
                onClick={() => setConfirmOpen(false)}
              >
                {t("photoArrange.confirm.cancel")}
              </BrutalistButton>
              <BrutalistButton
                className="w-full"
                onClick={() => {
                  setConfirmOpen(false);
                  handlePrint();
                }}
              >
                {t("photoArrange.confirm.confirm")}
              </BrutalistButton>
            </div>
          </div>
        </div>
      )}

      {changeTemplateOpen && templates[activeTemplate] && (
        <ChangeTemplateModal
          label={templateLabel(activeTemplate)}
          currentBackground={templates[activeTemplate].background}
          onPick={changeTemplate}
          onCancel={() => setChangeTemplateOpen(false)}
        />
      )}

      {tourOpen && !tourAwaitPreview && !previewOpen && !confirmOpen && !changeTemplateOpen && !previewPhotoOpen && !successOpen && !(timer.isExpired && !timerDismissed && !isAddonFlow) && (
        tourIntro ? (
          <ArrangeTourIntro onStart={() => setTourIntro(false)} onSkip={endTour} />
        ) : (
          <ArrangeTour
            step={tourStep}
            labels={{
              previewButton: t("photoArrange.actions.previewPrint"),
              nextButton: (canConfirm
                ? t("photoArrange.actions.finishPrint")
                : t("photoArrange.actions.nextPrint", { label: templateLabel(nextIncomplete) })
              ).replace(/\s*[→!]+$/, ""),
              morePrints: !canConfirm,
            }}
            onNext={() => setTourStep((step) => tourStepFor(step + 1, tourState))}
            onSkip={endTour}
          />
        )
      )}
    </div>
  );
}
