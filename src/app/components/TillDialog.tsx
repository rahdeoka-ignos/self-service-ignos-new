import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { rupiah } from "../../utils/sessionBill";
import { tillRequest, tillTime, type Till, type TillCheck } from "../../utils/till";
import { notify } from "../../utils/notify";
import { staffField, staffPrimary, staffSecondary } from "./StaffPinForm";

export type TillStep = "open" | "move" | "close";
const TITLES: Record<TillStep, string> = { open: "Buka kasir", move: "Uang masuk / keluar", close: "Tutup kasir" };

const chip = "min-h-11 cursor-pointer rounded-[10px] border border-[#d4d4d4] px-3 text-[14px] hover:bg-[#f5f5f5]";

const amountOf = (v: string) => Number(v.replace(/\D/g, "")) || 0;

function Label({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return <label htmlFor={htmlFor} className="mb-1.5 block text-[14px] font-medium">{children}</label>;
}

/** Rupiah with separators; "" means nothing typed yet, which is not the same as 0. */
function MoneyField({ id, value, onChange, autoFocus, placeholder = "0" }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; placeholder?: string }) {
  return (
    <div className="relative">
      <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-[#737373]">Rp</span>
      <input id={id} autoFocus={autoFocus} inputMode="numeric" autoComplete="off" placeholder={placeholder} value={value}
        onChange={(e) => { const digits = e.target.value.replace(/\D/g, "").slice(0, 9); onChange(digits ? Number(digits).toLocaleString("id-ID") : ""); }} className={`${staffField} !pl-10 tabular-nums`} />
    </div>
  );
}

/** Never filled in by itself: a difference belongs to whoever counted. */
function NameField({ names, value, onChange }: { names: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <Label htmlFor="till-name">Nama staf</Label>
      <input id="till-name" autoComplete="off" maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} className={staffField} />
      {names.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{names.slice(0, 4).map((n) => <button key={n} type="button" aria-pressed={n === value} onClick={() => onChange(n)} className={`${chip} max-w-full truncate ${n === value ? "border-[#171717]" : ""}`}>{n}</button>)}</div>}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 text-[15px] ${strong ? "font-semibold text-[#171717]" : "text-[#525252]"}`}>
      <span>{label}</span><span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

/** Staff count the cash drawer. When closing, what should be in it is only shown after the count, and only to the owner. */
export function TillDialog({ step, till, onClose, onChange }: { step: TillStep; till: Till; onClose: () => void; onChange: (till: Till) => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<"in" | "out">("out");
  const [reason, setReason] = useState("");
  const [left, setLeft] = useState("");
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState<TillCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const { shift, last } = till;
  const cash = amountOf(amount);

  useEffect(() => { if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : "Gagal. Coba lagi."); } finally { setBusy(false); }
  };
  const later = (t: Till) => (t.waiting ? " Terkirim ke owner setelah tersambung internet." : "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (step === "open") {
        const next = await tillRequest("open", { by: name, amount: cash });
        notify.success("Kasir Dibuka", `Uang awal ${rupiah(cash)}.${later(next)}`);
        onChange(next);
        onClose();
      } else if (step === "move") {
        const next = await tillRequest("move", { by: name, kind, amount: cash, reason });
        notify.success(kind === "in" ? "Uang Masuk Dicatat" : "Uang Keluar Dicatat", `${rupiah(cash)} · ${reason.trim()}.${later(next)}`);
        onChange(next);
        onClose();
      } else if (!checked) {
        setChecked(await tillRequest<TillCheck>("check", { counted: cash }));
        if (!left && shift) setLeft(Math.min(shift.amount, cash).toLocaleString("id-ID"));
      } else {
        const next = await tillRequest("close", { by: name, counted: cash, left: amountOf(left), note });
        notify.success("Kasir Ditutup", `Ditinggal di laci ${rupiah(amountOf(left))}.${later(next)}`);
        onChange(next);
        onClose();
      }
    });
  };

  const difference = checked?.totals ? cash - checked.totals.expected : null;
  const named = name.trim() !== "";
  const ready = step === "move" ? named && cash > 0 && reason.trim().length >= 3
    : step === "open" ? named && amount !== ""
    : !checked ? amount !== "" : named && left !== "" && amountOf(left) <= cash;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 font-['Inter',sans-serif]">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="till-title" className="max-h-[92dvh] w-full max-w-[420px] overflow-y-auto rounded-[16px] bg-white p-6 text-left text-[#171717] outline-none">
        <div className="mb-3 flex items-start justify-between gap-4">
          <h2 id="till-title" className="text-[20px] font-semibold leading-tight">{TITLES[step]}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup jendela" className="-m-2 flex size-11 cursor-pointer items-center justify-center rounded-full hover:bg-[#f5f5f5] disabled:opacity-40"><X size={20} aria-hidden="true" /></button>
        </div>
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="space-y-4">
            {step === "open" && (
              <>
                <div>
                  <Label htmlFor="till-amount">Uang di laci sekarang</Label>
                  <MoneyField id="till-amount" autoFocus value={amount} onChange={setAmount} />
                  {last && <button type="button" onClick={() => setAmount(last.left.toLocaleString("id-ID"))} className={`${chip} mt-2 tabular-nums`}>Sisa terakhir {rupiah(last.left)}</button>}
                </div>
                <NameField names={till.names} value={name} onChange={setName} />
              </>
            )}

            {step === "move" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {(["out", "in"] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={kind === k ? staffPrimary : staffSecondary}>{k === "in" ? "Uang masuk" : "Uang keluar"}</button>)}
                </div>
                <div><Label htmlFor="till-amount">Jumlah</Label><MoneyField id="till-amount" value={amount} onChange={setAmount} /></div>
                <div>
                  <Label htmlFor="till-reason">Keterangan</Label>
                  <input id="till-reason" autoComplete="off" maxLength={120} placeholder={kind === "in" ? "Contoh: tambahan uang kembalian" : "Contoh: beli tisu"} value={reason} onChange={(e) => setReason(e.target.value)} className={staffField} />
                </div>
                <NameField names={till.names} value={name} onChange={setName} />
              </>
            )}

            {step === "close" && !checked && (
              <div>
                <Label htmlFor="till-amount">Hitung semua uang di laci</Label>
                <MoneyField id="till-amount" autoFocus value={amount} onChange={setAmount} />
              </div>
            )}

            {step === "close" && checked && (
              <>
                <div className="divide-y divide-[#e5e5e5] border-y border-[#e5e5e5]">
                  {checked.totals && (
                    <div className="py-1.5">
                      <Row label="Uang awal" value={rupiah(checked.totals.opening)} />
                      <Row label="Penjualan cash" value={rupiah(checked.totals.sales)} />
                      {checked.totals.in > 0 && <Row label="Uang masuk" value={rupiah(checked.totals.in)} />}
                      {checked.totals.out > 0 && <Row label="Uang keluar" value={`− ${rupiah(checked.totals.out)}`} />}
                    </div>
                  )}
                  <div className="py-1.5">
                    {checked.totals && <Row label="Seharusnya" value={rupiah(checked.totals.expected)} />}
                    <Row label="Hitungan kamu" value={rupiah(cash)} />
                    {difference !== null && <Row strong label="Selisih" value={difference === 0 ? "Pas" : `${difference < 0 ? "Kurang" : "Lebih"} ${rupiah(Math.abs(difference))}`} />}
                  </div>
                </div>
                {checked.hidden && <p className="text-[14px] text-[#525252]">Pastikan hitungannya sudah benar sebelum lanjut.</p>}
                {!checked.totals && !checked.hidden && <p className="text-[14px] text-[#92400e]">Belum tersambung ke internet. Selisihnya dihitung nanti.</p>}
                {checked.totals && checked.late && <p className="text-[14px] text-[#92400e]">Ada pembayaran cash yang belum masuk web, jadi selisihnya bisa berubah.</p>}
                <div>
                  <Label htmlFor="till-left">Ditinggal di laci</Label>
                  <MoneyField id="till-left" value={left} onChange={setLeft} />
                  <p className={`mt-1.5 text-[14px] ${amountOf(left) > cash ? "text-[#b91c1c]" : "text-[#525252]"}`}>{amountOf(left) > cash ? "Lebih besar dari isi laci." : `Diambil ${rupiah(cash - amountOf(left))}`}</p>
                </div>
                <NameField names={till.names} value={name} onChange={setName} />
                <div>
                  <Label htmlFor="till-note">Catatan (opsional)</Label>
                  <input id="till-note" autoComplete="off" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={staffField} />
                </div>
              </>
            )}
          </fieldset>
          {error && <p role="alert" className="mt-3 text-[14px] text-[#b91c1c]">{error}</p>}
          <div className="mt-5 flex gap-2">
            {checked && <button type="button" disabled={busy} onClick={() => { setChecked(null); setError(null); }} className={`${staffSecondary} flex-1`}>Hitung ulang</button>}
            <button type="submit" disabled={busy || !ready} className={`${staffPrimary} flex-1`}>{busy ? "Tunggu…" : step === "open" ? "Buka kasir" : step === "move" ? "Simpan" : checked ? "Tutup kasir" : "Lanjut"}</button>
          </div>
        </form>
        {step === "move" && shift && shift.moves.length > 0 && (
          <ul aria-label="Yang sudah dicatat" className="mt-5 divide-y divide-[#e5e5e5] border-t border-[#e5e5e5] text-[14px]">
            {[...shift.moves].reverse().map((m) => (
              <li key={m.id} className="flex items-baseline justify-between gap-4 py-2.5">
                <span className="min-w-0 break-words">{m.reason}<span className="block text-[13px] text-[#737373]">{tillTime(m.at)} · {m.by}</span></span>
                <span className="shrink-0 tabular-nums">{m.kind === "in" ? "+" : "−"} {rupiah(m.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}
