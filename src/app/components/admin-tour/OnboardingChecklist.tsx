import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, Check, CircleHelp, X } from "lucide-react";
import { TOUR_EVENTS } from "./tourSteps.js";
import { fetchOnboarding, saveOnboarding, type OnboardingStatus, type OnboardingStep } from "./onboardingApi";

/**
 * "Langkah awal" on the Dashboard: what a new studio sets up before the kiosk is ready. Every step
 * is ticked from the real configuration by the kiosk server. Hidden once all are done or dismissed.
 */
export function OnboardingChecklist() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);

  const load = useCallback(() => {
    fetchOnboarding().then((s) => s && setStatus(s));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(TOUR_EVENTS.onboardingChanged, load);
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener(TOUR_EVENTS.onboardingChanged, load);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  if (!status || status.checklistDismissed || status.allDone) return null;

  const open = (step: OnboardingStep) => {
    if (step.action === "change-pin") window.dispatchEvent(new Event(TOUR_EVENTS.openChangePin));
    else if (step.path) navigate(step.path);
  };
  const dismiss = async () => {
    const next = await saveOnboarding({ checklistDismissed: true });
    setStatus(next ?? { ...status, checklistDismissed: true });
  };
  const nextStep = status.steps.find((s) => !s.done);

  return (
    <section aria-labelledby="onboarding-title" className="@container rounded-[20px] border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium uppercase tracking-[0.14em] text-[var(--admin-muted,#92989d)]">Langkah awal</p>
          <h2 id="onboarding-title" className="mt-1 text-[18px] font-semibold tracking-[-0.02em] text-[var(--admin-text,#f4f4f5)]">
            Siapkan studio sebelum kiosk dipakai customer
          </h2>
          <p className="mt-1 text-[13px] text-[var(--admin-muted,#92989d)]">
            {status.doneCount} dari {status.total} selesai. Langkah dicentang otomatis setelah dikerjakan.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => window.dispatchEvent(new Event(TOUR_EVENTS.start))} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-[var(--admin-accent-text,#c0d0e7)] hover:bg-[var(--admin-raised,#292b2f)]">
            <CircleHelp size={15} /> Tur menu
          </button>
          <button type="button" onClick={dismiss} aria-label="Sembunyikan langkah awal" title="Sembunyikan langkah awal" className="inline-flex size-9 items-center justify-center rounded-full text-[var(--admin-muted,#92989d)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)]">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--admin-raised,#292b2f)]" aria-hidden="true">
        <div className="h-full rounded-full bg-[#c0d0e7] transition-[width] duration-300" style={{ width: `${(status.doneCount / status.total) * 100}%` }} />
      </div>

      {/* Two columns only when the card itself is wide enough (not the window: the sidebar takes space). */}
      <ol className="mt-4 grid gap-2 @3xl:grid-cols-2">
        {status.steps.map((step, i) => (
          <li key={step.id} className={`flex items-start gap-3 rounded-[14px] px-3.5 py-3 ${step === nextStep ? "bg-[var(--admin-raised,#292b2f)]" : ""}`}>
            <span
              className={`mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${step.done ? "bg-[#c0d0e7] text-[#111b23]" : "border border-[var(--admin-border-strong,#41474e)] text-[var(--admin-muted,#92989d)]"}`}
              aria-label={step.done ? "Selesai" : `Langkah ${i + 1}`}
            >
              {step.done ? <Check size={14} strokeWidth={2.5} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-[14px] font-medium ${step.done ? "text-[var(--admin-muted,#92989d)] line-through decoration-[var(--admin-border-strong,#41474e)]" : "text-[var(--admin-text,#f4f4f5)]"}`}>{step.label}</p>
              {!step.done && <p className="mt-0.5 text-[12px] leading-5 text-[var(--admin-muted,#92989d)]">{step.hint}</p>}
            </div>
            {!step.done && (
              <button type="button" onClick={() => open(step)} className="inline-flex shrink-0 items-center gap-1 self-center rounded-full px-3 py-1.5 text-[12px] font-medium text-[var(--admin-accent-text,#c0d0e7)] hover:bg-[var(--admin-border,#202325)]">
                {step.action === "change-pin" ? "Ganti PIN" : "Buka"} <ArrowRight size={13} />
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
