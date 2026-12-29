import { useCallback, useEffect, useState } from "react";
import { rupiah } from "../../utils/sessionBill";
import { tillRequest, tillTime, type Till } from "../../utils/till";
import { TillDialog, type TillStep } from "./TillDialog";

const button = "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--admin-border-interactive,#34373b)] px-3.5 py-2 text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] hover:bg-[var(--admin-raised,#292b2f)]";
const primary = "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--admin-text,#f4f4f5)] px-3.5 py-2 text-[13px] font-medium text-[var(--admin-canvas,#111114)]";

/** Admin → Kasir: is the cash drawer of this branch open, since when, and by whom. Nothing when the studio does not use it. */
export function TillCard() {
  const [till, setTill] = useState<Till | null>(null);
  const [step, setStep] = useState<TillStep | null>(null);
  const load = useCallback(() => { tillRequest().then(setTill).catch(() => {}); }, []); // a failed question keeps the last answer
  const close = useCallback(() => { setStep(null); load(); }, [load]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60_000); // another booth may open or close it
    return () => window.clearInterval(timer);
  }, [load]);

  if (!till?.enabled) return null;
  const { shift, last } = till;
  const forgotten = shift && new Date(shift.at).toDateString() !== new Date().toDateString();
  const sum = (kind: "in" | "out") => (shift?.moves ?? []).filter((m) => m.kind === kind).reduce((n, m) => n + m.amount, 0);
  const details = shift
    ? [`${tillTime(shift.at)} · ${shift.by}`, `Uang awal ${rupiah(shift.amount)}`, sum("in") && `Masuk ${rupiah(sum("in"))}`, sum("out") && `Keluar ${rupiah(sum("out"))}`]
    : [last ? `Sisa terakhir ${rupiah(last.left)}` : "Hitung uang di laci sebelum mulai", last && `ditutup ${last.by}, ${tillTime(last.at)}`];

  return (
    <section aria-label="Laci kasir" className="rounded-2xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] px-5 py-4">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">
            <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${!shift || forgotten ? "bg-[#d9a441]" : "bg-[#5d9471]"}`} />
            {!shift ? "Kasir belum dibuka" : forgotten ? "Kasir kemarin belum ditutup" : "Kasir buka"}
          </p>
          <p className="mt-0.5 text-[13px] tabular-nums text-[var(--admin-muted,#92989d)]">{details.filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {shift ? (
            <>
              <button type="button" onClick={() => setStep("move")} className={button}>Uang masuk / keluar</button>
              <button type="button" onClick={() => setStep("close")} className={forgotten ? primary : button}>Tutup kasir</button>
            </>
          ) : <button type="button" onClick={() => setStep("open")} className={primary}>Buka kasir</button>}
        </div>
      </div>
      {till.waiting > 0 && <p className="mt-3 text-[13px] text-[var(--admin-secondary,#c3c7ca)]">Belum tersambung ke internet. Catatan kasir terkirim sendiri nanti.</p>}
      {till.notice && (
        <p role="alert" className="mt-3 flex items-start justify-between gap-4 text-[13px] text-[var(--admin-secondary,#c3c7ca)]">
          <span>{till.notice}</span>
          <button type="button" onClick={() => { tillRequest("dismiss").then(setTill).catch(() => {}); }} className="shrink-0 cursor-pointer font-medium text-[var(--admin-text,#f4f4f5)] underline underline-offset-2">Mengerti</button>
        </p>
      )}
      {step && <TillDialog step={step} till={till} onClose={close} onChange={setTill} />}
    </section>
  );
}
