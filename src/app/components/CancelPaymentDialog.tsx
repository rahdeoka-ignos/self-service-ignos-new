import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { billRequest, PAY_LABELS, rupiah, type BillRef } from "../../utils/sessionBill";
import { notify } from "../../utils/notify";
import type { SessionPayment } from "../../types/booking";
import { StaffPinForm, staffField, staffPrimary, staffSecondary } from "./StaffPinForm";

const REASONS = ["Salah cara bayar", "Salah sesi", "Customer batal"];
const OTHER = "Lainnya";

/** Takes a payment back with the owner's PIN and a reason; the session is unpaid again (backend/webBooking.js cancelPayment). */
export function CancelPaymentDialog({ session, name, payment, onClose }: { session: BillRef; name: string; payment: SessionPayment; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const reason = picked === OTHER ? other.trim() : picked ?? "";

  useEffect(() => dialog.current?.focus(), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const cancel = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      await billRequest(session, "cancel-payment", { pin, reason });
      notify.success("Pembayaran Dibatalkan", payment.method === "cash" && picked === "Customer batal" ? `Kembalikan ${rupiah(payment.amount)} ke customer.` : `${name} kembali ke belum dibayar.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal. Coba lagi.");
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 font-['Inter',sans-serif]">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="cancel-title" className="max-h-[92dvh] w-full max-w-[420px] overflow-y-auto rounded-[16px] bg-white p-6 text-left text-[#171717] shadow-xl outline-none">
        <div className="mb-3 flex items-start justify-between gap-4">
          <h2 id="cancel-title" className="text-[20px] font-semibold leading-tight">Batalkan pembayaran</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="-m-2 flex size-11 cursor-pointer items-center justify-center rounded-full hover:bg-[#f5f5f5] disabled:opacity-40"><X size={20} /></button>
        </div>
        <p className="flex items-baseline justify-between gap-4 border-y border-[#e5e5e5] py-3 text-[15px]">
          <span className="min-w-0 break-words text-[#525252]">{name}</span>
          <span className="shrink-0 font-semibold tabular-nums">{payment.method ? `${PAY_LABELS[payment.method]} ${rupiah(payment.amount)}` : "Lunas saat booking"}</span>
        </p>
        <fieldset className="mt-4" disabled={busy}>
          <legend className="mb-1.5 text-[14px] font-medium">Alasan</legend>
          <div className="grid grid-cols-2 gap-2">
            {[...REASONS, OTHER].map((r) => <button key={r} type="button" aria-pressed={picked === r} onClick={() => setPicked(r)} className={picked === r ? staffPrimary : staffSecondary}>{r}</button>)}
          </div>
          {picked === OTHER && <input autoFocus aria-label="Tulis alasannya" placeholder="Tulis alasannya" maxLength={160} value={other} onChange={(e) => setOther(e.target.value)} className={`${staffField} mt-2`} />}
        </fieldset>
        <div className="mt-4"><StaffPinForm label="PIN owner" action="Batalkan" ready={reason.length >= 3} busy={busy} onSubmit={(pin) => void cancel(pin)} /></div>
        {payment.status === "manual" && <p className="mt-3 text-[14px] text-[#92400e]">Nota yang dibuat di Kasir web dibatalkan sendiri di sana.</p>}
        {error && <p role="alert" className="mt-3 text-[14px] text-[#b91c1c]">{error}</p>}
      </div>
    </div>,
    document.body,
  );
}
