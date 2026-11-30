import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, X } from "lucide-react";
import { TOUR_STEPS } from "./tourSteps.js";

type Rect = { top: number; left: number; width: number; height: number };

const CARD_WIDTH = 340;
const GAP = 16;
const PAD = 6;

function measure(target: string | null): Rect | null {
  if (!target) return null;
  const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
}

/** Card beside the spotlight: to the right when it fits (sidebar items), else below (top-bar button). */
function cardPosition(rect: Rect | null, cardHeight: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!rect) return { top: Math.max(GAP, (vh - cardHeight) / 2), left: Math.max(GAP, (vw - CARD_WIDTH) / 2) };
  const clampTop = (t: number) => Math.min(Math.max(GAP, t), Math.max(GAP, vh - cardHeight - GAP));
  const clampLeft = (l: number) => Math.min(Math.max(GAP, l), Math.max(GAP, vw - CARD_WIDTH - GAP));
  if (rect.left + rect.width + GAP + CARD_WIDTH <= vw - GAP) {
    return { top: clampTop(rect.top + rect.height / 2 - cardHeight / 2), left: rect.left + rect.width + GAP };
  }
  return { top: clampTop(rect.top + rect.height + GAP), left: clampLeft(rect.left + rect.width - CARD_WIDTH) };
}

/**
 * Spotlight tour over the admin layout. `step` is controlled by AdminLayout (it survives page changes
 * through sessionStorage). onOpenPage navigates to the step's menu and keeps the tour going.
 */
export function AdminTour({
  step,
  onStep,
  onClose,
  onOpenPage,
}: {
  step: number;
  onStep: (next: number) => void;
  onClose: (finished: boolean) => void;
  onOpenPage: (path: string) => void;
}) {
  const current = TOUR_STEPS[step];
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(220);
  const cardRef = useRef<HTMLDivElement>(null);
  const isLast = step === TOUR_STEPS.length - 1;
  const isMenu = typeof current?.target === "string" && current.target.startsWith("/admin");

  // Follow the highlighted element (the sidebar may still be sliding open, or the window resized).
  useLayoutEffect(() => {
    if (!current) return;
    const el = current.target ? document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(current.target)}"]`) : null;
    el?.scrollIntoView({ block: "nearest" });
    const update = () => {
      const next = measure(current.target);
      setRect((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      if (cardRef.current) setCardHeight(cardRef.current.offsetHeight);
    };
    update();
    const timer = setInterval(update, 150);
    window.addEventListener("resize", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", update);
    };
  }, [step, current]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(false); }
      if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); isLast ? onClose(true) : onStep(step + 1); }
      if (e.key === "ArrowLeft" && step > 0) { e.preventDefault(); onStep(step - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, isLast, onClose, onStep]);

  if (!current) return null;
  const pos = cardPosition(rect, cardHeight);

  return (
    <div className="fixed inset-0 z-[9000]" role="dialog" aria-modal="true" aria-labelledby="admin-tour-title">
      {/* Clicks outside the card do nothing: the tour is closed with Lewati / Selesai / Esc. */}
      <div className="absolute inset-0" />
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[16px] ring-2 ring-[#c0d0e7] transition-all duration-200 motion-reduce:transition-none"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height, boxShadow: "0 0 0 9999px rgba(8, 10, 12, 0.66)" }}
        />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 bg-[rgba(8,10,12,0.66)]" />
      )}

      <div
        ref={cardRef}
        className="absolute rounded-2xl border border-[var(--admin-border-strong,#41474e)] bg-[var(--admin-card,#1c1f20)] p-5 text-[var(--admin-text,#f4f4f5)] shadow-2xl"
        style={{ top: pos.top, left: pos.left, width: CARD_WIDTH }}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">
            {step + 1} dari {TOUR_STEPS.length}
          </span>
          <button type="button" onClick={() => onClose(false)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-[var(--admin-muted,#92989d)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)]">
            Lewati <X size={13} />
          </button>
        </div>
        <div className="mb-3 h-1 overflow-hidden rounded-full bg-[var(--admin-raised,#292b2f)]">
          <div className="h-full rounded-full bg-[#c0d0e7] transition-[width] duration-200" style={{ width: `${((step + 1) / TOUR_STEPS.length) * 100}%` }} />
        </div>
        <h2 id="admin-tour-title" className="text-[16px] font-semibold tracking-[-0.02em]">{current.title}</h2>
        <p className="mt-1.5 text-[13px] leading-5 text-[var(--admin-secondary,#c3c7ca)]">{current.body}</p>
        {isMenu && (
          <button type="button" onClick={() => onOpenPage(current.target as string)} className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--admin-accent-text,#c0d0e7)] hover:underline">
            Buka halaman ini <ArrowUpRight size={13} />
          </button>
        )}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={() => onStep(step - 1)} disabled={step === 0} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] text-[var(--admin-muted,#92989d)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] disabled:opacity-0">
            <ArrowLeft size={15} /> Kembali
          </button>
          <button type="button" autoFocus onClick={() => (isLast ? onClose(true) : onStep(step + 1))} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#c0d0e7] px-4 text-[13px] font-semibold text-[#111b23] hover:bg-[#d4e0f0]">
            {isLast ? "Selesai" : step === 0 ? "Mulai tur" : "Lanjut"} {!isLast && <ArrowRight size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}
