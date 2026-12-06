import { useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { ARRANGE_TOUR_STEPS, VISIBLE_TOUR_STEPS, tourText } from "./arrangeTourSteps.js";

type Rect = { top: number; left: number; width: number; height: number };
type Side = "top" | "bottom" | "left" | "right";

const CARD_WIDTH = 440;
const GAP = 20;
const PAD = 10;
// Where the card goes per step, so it never covers what the customer has to touch next.
const SIDES: Record<string, Side[]> = {
  pick: ["top", "bottom", "right"],
  preview: ["bottom", "right"],
  adjust: ["left", "top", "bottom"],
  fill: ["top", "left", "bottom"],
  check: ["top", "left"],
  next: ["top", "left"],
};

/** Button labels from the page, for steps whose text names them (arrangeTourSteps.js). */
export type TourLabels = { previewButton: string; nextButton: string; morePrints: boolean };

function measure(target: string): Rect | null {
  const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
}

/**
 * Scroll the element into view inside its own scrolling panel only. scrollIntoView would also
 * shift the page's overflow-hidden containers, which the customer cannot scroll back.
 */
function reveal(el: HTMLElement | null) {
  for (let p = el?.parentElement; el && p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy !== "auto" && oy !== "scroll") || p.scrollHeight <= p.clientHeight) continue;
    const pr = p.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (er.bottom > pr.bottom) p.scrollTop += er.bottom - pr.bottom + 16;
    else if (er.top < pr.top) p.scrollTop -= pr.top - er.top + 16;
    return;
  }
}

/** The first side with room for the card; else centred. Always kept inside the screen. */
function cardPosition(rect: Rect | null, h: number, sides: Side[]) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampTop = (t: number) => Math.min(Math.max(GAP, t), Math.max(GAP, vh - h - GAP));
  const clampLeft = (l: number) => Math.min(Math.max(GAP, l), Math.max(GAP, vw - CARD_WIDTH - GAP));
  const centred = { top: (vh - h) / 2, left: (vw - CARD_WIDTH) / 2 };
  if (!rect) return centred;
  const midX = clampLeft(rect.left + rect.width / 2 - CARD_WIDTH / 2);
  const midY = clampTop(rect.top + rect.height / 2 - h / 2);
  for (const side of sides) {
    if (side === "top" && rect.top - GAP - h >= GAP) return { top: rect.top - GAP - h, left: midX };
    if (side === "bottom" && rect.top + rect.height + GAP + h <= vh - GAP) return { top: rect.top + rect.height + GAP, left: midX };
    if (side === "left" && rect.left - GAP - CARD_WIDTH >= GAP) return { top: midY, left: rect.left - GAP - CARD_WIDTH };
    if (side === "right" && rect.left + rect.width + GAP + CARD_WIDTH <= vw - GAP) return { top: midY, left: rect.left + rect.width + GAP };
  }
  return { top: clampTop(rect.top + GAP), left: midX }; // over the top of the element
}

/**
 * Spotlight tour on the Susun Foto screen. Unlike the admin tour the page stays usable: the
 * customer taps the real gallery and slots, and the page moves `step` on (arrangeTourSteps.js).
 */
export function ArrangeTour({
  step,
  labels,
  onNext,
  onSkip,
}: {
  step: number;
  labels: TourLabels;
  onNext: () => void;
  onSkip: () => void;
}) {
  const current = ARRANGE_TOUR_STEPS[step];
  const shown = Boolean(current && !current.hidden);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(240);
  const cardRef = useRef<HTMLDivElement>(null);

  // Follow the element: slots appear, photos load and the panel scrolls while the tour is open.
  useLayoutEffect(() => {
    if (!current || current.hidden) return;
    reveal(document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(current.target)}"]`));
    const update = () => {
      const next = measure(current.target);
      setRect((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      if (cardRef.current) setCardHeight(cardRef.current.offsetHeight);
    };
    update();
    const timer = setInterval(update, 200);
    window.addEventListener("resize", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", update);
    };
  }, [current]);

  // A hidden step leaves the screen to the customer (no dimming, no card) until it is done.
  if (!shown) return null;
  const visibleIndex = VISIBLE_TOUR_STEPS.indexOf(current);
  const pos = cardPosition(rect, cardHeight, SIDES[current.id] || ["top", "bottom"]);

  return (
    // The layer lets every tap through to the page; only the card catches its own buttons.
    <div className="pointer-events-none fixed inset-0 z-[900]" aria-live="polite">
      {/* Separate keys: reusing the full-screen dim node would slide the spotlight in from the top-left corner. */}
      {rect ? (
        <div
          key="spotlight"
          aria-hidden="true"
          className="absolute rounded-3xl ring-[6px] ring-yellow-300 transition-all duration-300 motion-reduce:transition-none"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height, boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)" }}
        >
          <span className="absolute -inset-2 animate-pulse rounded-[28px] ring-4 ring-yellow-300/80 motion-reduce:animate-none" />
        </div>
      ) : (
        <div key="dim" aria-hidden="true" className="absolute inset-0 bg-black/55" />
      )}

      <div
        ref={cardRef}
        data-kiosk-ui="dialog"
        role="dialog"
        aria-labelledby="arrange-tour-title"
        className="pointer-events-auto absolute rounded-2xl border-4 border-black bg-white p-7 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] transition-[top,left] duration-300 motion-reduce:transition-none"
        style={{ top: pos.top, left: pos.left, width: CARD_WIDTH }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2" aria-label={`Langkah ${visibleIndex + 1} dari ${VISIBLE_TOUR_STEPS.length}`}>
            {VISIBLE_TOUR_STEPS.map((s, i) => (
              <span key={s.id} className={`h-3 rounded-full border-2 border-black transition-all ${i === visibleIndex ? "w-10 bg-black" : i < visibleIndex ? "w-3 bg-black" : "w-3 bg-white"}`} />
            ))}
          </div>
          <button type="button" onClick={onSkip} className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-base font-semibold text-gray-500 hover:bg-gray-100 hover:text-black cursor-pointer">
            Lewati <X size={16} />
          </button>
        </div>
        <h2 id="arrange-tour-title" className="text-3xl font-bold leading-tight">{tourText(current.title, labels)}</h2>
        <p className="mt-2 text-xl leading-snug text-gray-700">{tourText(current.body, labels)}</p>
        {current.button ? (
          <button
            type="button"
            onClick={onNext}
            data-kiosk-ui="control"
            className="mt-5 w-full rounded-xl border-4 border-black bg-black px-6 py-3 text-xl font-bold text-white hover:bg-gray-800 cursor-pointer"
          >
            {current.button}
          </button>
        ) : null}
      </div>
    </div>
  );
}
