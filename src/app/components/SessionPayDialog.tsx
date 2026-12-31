import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { useBranding } from "../../context/BrandingContext";
import { inDesktopKiosk } from "../../utils/desktopApp.js";
import { billRequest, PAY_LABELS, paidReceipt, printPaidReceipt, rupiah, sendReceiptToDrive, type BillRef } from "../../utils/sessionBill";
import { KeepsakeDialog } from "./KeepsakeDialog";
import { StaffPinForm, staffField as field, staffPrimary as primary, staffSecondary as secondary } from "./StaffPinForm";
import type { BillAnswer, BillItem, OpenBill, PayMethod } from "../../types/booking";

interface Props {
  session: BillRef;
  customerName: string;
  customerPhone?: string;
  /** On the customer screen a staff PIN opens the dialog; in the admin the staff is already known. */
  askPin: boolean;
  onClose: () => void;
  /** After every change: another booking, or paid. */
  onChange: (answer: BillAnswer) => void;
}

function Line({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 ${strong ? "text-[18px] font-semibold text-[#171717]" : "text-[15px] text-[#525252]"}`}>
      <span className="min-w-0 break-words">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}
const itemLine = (i: BillItem, key: string) => <Line key={key} label={i.qty > 1 ? `${i.name} × ${i.qty}` : i.name} value={i.bonus && !i.price ? "Gratis" : i.price < 0 ? `−${rupiah(-i.qty * i.price)}` : rupiah(i.qty * i.price)} />;

const KEEPSAKE_NOTES = { empty: "", waiting: "Dikirim setelah notanya masuk", saved: "Tersimpan", none: "Sesi ini tanpa kartu member" };

/** Cash notes that make sense for this amount: exact, and the next round ones. */
function cashChoices(due: number): number[] {
  const up = [10000, 50000, 100000].map((step) => Math.ceil(due / step) * step);
  return Array.from(new Set([due, ...up])).slice(0, 4);
}

/** Staff takes the payment of one session: PIN, booking and bill, then the printed receipt (backend/webBooking.js). */
export function SessionPayDialog({ session, customerName, customerPhone, askPin, onClose, onChange }: Props) {
  const { effectiveBranding } = useBranding();
  const [open, setOpen] = useState<OpenBill | null>(null);
  const [method, setMethod] = useState<PayMethod>("cash");
  const [received, setReceived] = useState("");
  const [phone, setPhone] = useState(customerPhone || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [waLink, setWaLink] = useState<string | null>(null);
  const [memberCode, setMemberCode] = useState("");
  const [picking, setPicking] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  const run = useCallback(async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : "Gagal. Coba lagi."); } finally { setBusy(false); }
  }, []);

  const openBill = useCallback((withPin?: string) => run(async () => {
    setOpen(await billRequest<OpenBill>(session, "open", { pin: withPin }));
  }), [run, session]);

  const started = useRef(false);
  useEffect(() => {
    if (!askPin && !started.current) { started.current = true; void openBill(); }
  }, [askPin, openBill]);
  useEffect(() => { (dialog.current?.querySelector<HTMLElement>("input") ?? dialog.current)?.focus(); }, [open === null]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy && !picking) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, picking, onClose]);

  const update = (answer: BillAnswer & { blocked?: string | null }) => {
    setOpen((o) => (o ? { ...o, ...answer, blocked: answer.blocked ?? null } : o));
    onChange(answer);
  };
  const print = async (answer: BillAnswer) => {
    if (!answer.payment) return;
    const receipt = paidReceipt(answer.bill, answer.payment, { name: customerName, phone: customerPhone }, effectiveBranding);
    void sendReceiptToDrive(session, receipt);
    try {
      const printed = await printPaidReceipt(receipt, askPin);
      setNotice(printed ? "Struk dikirim ke printer." : "Printer struk belum diatur. Kirim struknya lewat WhatsApp.");
    } catch (err) {
      setError(`Struk belum tercetak. ${err instanceof Error ? err.message : ""}`.trim());
    }
  };

  const bill = open?.bill;
  const payment = open?.payment;
  const got = Number(received.replace(/\D/g, "")) || 0;
  const free = open?.member?.state === "member" && !!open.member.bonus && bill?.due === 0;
  const short = method === "cash" && received !== "" && !!bill && got < bill.due;

  const pickBooking = (id: string) => run(async () => {
    setReceived("");
    update(await billRequest<BillAnswer & { blocked: string | null }>(session, "booking", { ticket: open!.ticket, booking: id ? Number(id) : null }));
  });
  const setMember = (answer: { code: string } | { new: true }) => run(async () => {
    setReceived("");
    update({ ...await billRequest<BillAnswer>(session, "member", { ticket: open!.ticket, ...answer }), blocked: open!.blocked });
    setMemberCode("");
  });
  const pay = () => run(async () => {
    const answer = await billRequest<BillAnswer>(session, "pay", { ticket: open!.ticket, method, due: bill!.due, received: method === "cash" ? got || bill!.due : null });
    update(answer);
    await print(answer);
  });
  const sendWhatsApp = () => run(async () => {
    const answer = await billRequest<BillAnswer & { waUrl?: string; phoneMasked: string }>(session, "whatsapp", { ticket: open!.ticket, phone });
    if (!answer.waUrl) return setNotice(`Struk terkirim ke WhatsApp ${answer.phoneMasked}.`);
    const opened = window.open(answer.waUrl, "_blank");
    if (!opened && !inDesktopKiosk()) setWaLink(answer.waUrl);
    else setNotice(`WhatsApp dibuka untuk ${answer.phoneMasked}. Tekan kirim di sana.`);
  });

  // On the body: the kiosk cards are transformed, and a fixed child would stay inside them.
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 font-['Inter',sans-serif]">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pay-title" className="max-h-[92dvh] w-full max-w-[460px] overflow-y-auto rounded-[16px] bg-white p-6 outline-none text-left text-[#171717] shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id="pay-title" className="text-[20px] font-semibold leading-tight">{payment ? "Sudah dibayar" : "Terima pembayaran"}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="-m-2 flex size-11 items-center justify-center rounded-full hover:bg-[#f5f5f5] cursor-pointer disabled:opacity-40"><X size={20} /></button>
        </div>

        {!open && askPin && <StaffPinForm busy={busy} onSubmit={(pin) => void openBill(pin)} />}
        {!open && !askPin && !error && <p className="flex items-center gap-2 py-6 text-[15px] text-[#525252]"><Loader2 size={18} className="animate-spin" />Membuka tagihan…</p>}

        {open && bill && (
          <>
            {!payment && (open.bookings.length > 0 || bill.booking) && (
              <div className="mb-3">
                <label htmlFor="pay-booking" className="mb-1.5 block text-[14px] font-medium">Booking</label>
                <select id="pay-booking" value={bill.booking?.id ?? ""} disabled={busy} onChange={(e) => void pickBooking(e.target.value)} className={field}>
                  <option value="">Tanpa booking</option>
                  {bill.booking && !open.bookings.some((b) => b.id === bill.booking!.id) && <option value={bill.booking.id}>{bill.booking.time} · {bill.booking.name} · {bill.booking.product}</option>}
                  {open.bookings.map((b) => <option key={b.id} value={b.id}>{b.time} · {b.name} · {b.product}</option>)}
                </select>
              </div>
            )}
            {!payment && open.member?.state === "ask" && (
              <div className="mb-3 rounded-[10px] bg-[#fffbeb] p-3">
                <p className="text-[15px] font-medium">Sepertinya ini {open.member.maybe.name}?</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" disabled={busy} onClick={() => void setMember({ new: true })} className={secondary}>Bukan</button>
                  <button type="button" disabled={busy} onClick={() => open.member?.state === "ask" && void setMember({ code: open.member.maybe.code })} className={primary}>Ya</button>
                </div>
              </div>
            )}
            {open.member?.state === "member" && <p className="mb-3 text-[15px]"><span className="font-medium">Member {open.member.name}</span> · kunjungan ke-{open.member.visit}{open.member.bonus ? <strong className="block font-semibold text-[#166534]">Berikan: {open.member.bonus.label}</strong> : null}</p>}
            {!payment && open.member?.state === "none" && !bill.extraOf && bill.items.length > 0 && (
              <details className="mb-3 text-[15px]">
                <summary className="flex min-h-11 cursor-pointer items-center font-medium">Punya kode member</summary>
                <div className="flex gap-2">
                  <input aria-label="Kode member" autoComplete="off" autoCapitalize="characters" maxLength={9} placeholder="Ada di kartunya" value={memberCode} onChange={(e) => setMemberCode(e.target.value.toUpperCase())} className={`${field} min-w-0 flex-1`} />
                  <button type="button" disabled={busy || memberCode.replace(/[^A-Z0-9]/g, "").length !== 8} onClick={() => void setMember({ code: memberCode })} className={`${secondary} shrink-0`}>Pakai</button>
                </div>
              </details>
            )}
            <div className="border-y border-[#e5e5e5] py-2">
              {bill.items.map((i, n) => itemLine(i, `i${n}`))}
              {bill.extras.map((i, n) => itemLine(i, `e${n}`))}
              <Line label="Total" value={rupiah(bill.total)} />
              {bill.paid > 0 && <Line label="Sudah dibayar" value={`−${rupiah(bill.paid)}`} />}
              {payment ? <Line strong label={payment.method ? `Dibayar ${PAY_LABELS[payment.method]}` : "Lunas saat booking"} value={rupiah(payment.amount)} /> : <Line strong label="Sisa bayar" value={rupiah(bill.due)} />}
              {payment && payment.change > 0 && <Line label="Kembalian" value={rupiah(payment.change)} />}
            </div>

            {open.keepsake && (
              <div className="flex items-center justify-between gap-4 border-b border-[#e5e5e5] py-2.5">
                <p className="min-w-0 text-[15px]">Foto kenangan{KEEPSAKE_NOTES[open.keepsake.state] && <span className="block text-[14px] text-[#525252]">{KEEPSAKE_NOTES[open.keepsake.state]}</span>}</p>
                {open.keepsake.state !== "none" && <button type="button" disabled={busy} onClick={() => setPicking(true)} className={`${secondary} shrink-0`}>{open.keepsake.state === "empty" ? "Pilih foto" : "Ganti"}</button>}
              </div>
            )}

            {!payment && (
              <>
                {!open.online && <p className="mt-3 text-[14px] text-[#92400e]">Web booking sedang tidak terjangkau. Angkanya dari data terakhir, notanya terkirim begitu tersambung lagi.</p>}
                {bill.booking?.notes.map((n) => <p key={n} className="mt-3 text-[14px] text-[#92400e]">{n}</p>)}
                {open.blocked ? <p role="alert" className="mt-3 rounded-[10px] bg-[#fef2f2] p-3 text-[14px] text-[#991b1b]">{open.blocked}</p> : (
                  <>
                    {bill.due > 0 && (
                      <fieldset className="mt-4" disabled={busy}>
                        <legend className="mb-1.5 text-[14px] font-medium">Dibayar pakai</legend>
                        <div className="grid grid-cols-3 gap-2">
                          {(Object.keys(PAY_LABELS) as PayMethod[]).map((m) => <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} className={method === m ? primary : secondary}>{PAY_LABELS[m]}</button>)}
                        </div>
                        {method === "cash" && (
                          <div className="mt-3">
                            <label htmlFor="pay-received" className="mb-1.5 block text-[14px] font-medium">Uang diterima</label>
                            <input id="pay-received" inputMode="numeric" autoComplete="off" placeholder={bill.due.toLocaleString("id-ID")} value={received} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "").slice(0, 9)); setReceived(n ? n.toLocaleString("id-ID") : ""); }} className={field} />
                            <div className="mt-2 flex flex-wrap gap-2">{cashChoices(bill.due).map((n) => <button key={n} type="button" onClick={() => setReceived(n.toLocaleString("id-ID"))} className="h-11 rounded-[10px] border border-[#d4d4d4] px-3 text-[14px] tabular-nums hover:bg-[#f5f5f5] cursor-pointer">{n === bill.due ? "Uang pas" : n.toLocaleString("id-ID")}</button>)}</div>
                            {received !== "" && <Line label={short ? "Masih kurang" : "Kembalian"} value={rupiah(Math.abs(got - bill.due))} />}
                          </div>
                        )}
                        {method !== "cash" && <p className="mt-3 text-[14px] text-[#525252]">Cek dulu uangnya sudah masuk.</p>}
                      </fieldset>
                    )}
                    <button type="button" onClick={() => void pay()} disabled={busy || short || (bill.due === 0 && !bill.booking && !free)} className={`${primary} mt-4 w-full`}>{busy ? "Menyimpan…" : bill.due > 0 ? `Terima ${rupiah(bill.due)}` : "Buat struk"}</button>
                  </>
                )}
              </>
            )}

            {payment && (
              <div className="mt-3 space-y-3">
                {payment.status === "refused" && <p role="alert" className="rounded-[10px] bg-[#fef2f2] p-3 text-[14px] text-[#991b1b]">Nota belum masuk web. {payment.error}</p>}
                {payment.status === "pending" && <p className="text-[14px] text-[#92400e]">Nota menunggu internet dan terkirim sendiri.</p>}
                <div className="flex gap-2">
                  <input aria-label="Nomor WhatsApp pelanggan" type="tel" autoComplete="off" placeholder="Nomor WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value)} className={`${field} min-w-0 flex-1`} />
                  <button type="button" onClick={() => void sendWhatsApp()} disabled={busy || phone.replace(/\D/g, "").length < 9} className={`${secondary} shrink-0`}>Kirim struk</button>
                </div>
                {waLink && <a href={waLink} target="_blank" rel="noreferrer" onClick={() => setWaLink(null)} className="block text-[15px] font-medium underline">Buka WhatsApp</a>}
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => void run(() => print(open))} disabled={busy} className={secondary}>Cetak lagi</button>
                  <button type="button" onClick={onClose} disabled={busy} className={primary}>Selesai</button>
                </div>
              </div>
            )}
          </>
        )}

        {notice && <p role="status" className="mt-3 text-[14px] text-[#166534]">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-[14px] text-[#b91c1c]">{error}</p>}
        {error && !open && !askPin && <button type="button" onClick={() => void openBill()} className={`${secondary} mt-3 w-full`}>Coba lagi</button>}
      </div>
      {picking && open && <KeepsakeDialog session={session} name={customerName || bill?.booking?.name || ""} ticket={open.ticket} onClose={() => setPicking(false)} onSaved={(answer) => update({ ...answer, blocked: open.blocked })} />}
    </div>,
    document.body,
  );
}
