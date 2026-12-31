import { useEffect, useRef, useState } from "react";
import { useBranding } from "../../context/BrandingContext";
import { billRequest, PAY_LABELS, paidReceipt, printPaidReceipt, rupiah, sendReceiptToDrive, unpaidReceipt } from "../../utils/sessionBill";
import type { BillAnswer } from "../../types/booking";
import { MemberCard } from "./MemberCard";
import { SessionPayDialog } from "./SessionPayDialog";

/** The bill on the last page, for studios that take payments on the kiosk: what is left to pay, and staff taking it. */
export function SessionBillCard({ sessionId, customerName }: { sessionId: string; customerName: string }) {
  const { effectiveBranding } = useBranding();
  const [answer, setAnswer] = useState<BillAnswer | null>(null);
  const [paying, setPaying] = useState(false);
  const [payingFirst, setPayingFirst] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const load = async () => {
    try {
      const first = await billRequest<BillAnswer>(sessionId);
      setAnswer(first);
      if (first.payment) void sendReceiptToDrive(sessionId, paidReceipt(first.bill, first.payment, { name: customerName }, effectiveBranding));
      else if (!first.payHere && first.bill.total > 0) void sendReceiptToDrive(sessionId, unpaidReceipt(sessionId, first.bill, { name: customerName }, effectiveBranding));
      if (!first.connected || first.payment || !first.bill.booking || first.bill.due > 0) return;
      // Paid in full with the booking: the receipt is made and printed without staff.
      const settled = await billRequest<BillAnswer>(sessionId, "pay", {});
      setAnswer(settled);
      if (settled.payment) {
        const receipt = paidReceipt(settled.bill, settled.payment, { name: customerName }, effectiveBranding);
        void sendReceiptToDrive(sessionId, receipt);
        await printPaidReceipt(receipt, true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tagihan belum bisa dibuka.");
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, []);

  // The cashier can take this payment on the cashier computer: the bill here follows.
  const unpaid = !!answer?.payHere && !answer.payment && answer.bill.due > 0;
  useEffect(() => {
    if (!unpaid) return;
    const timer = setInterval(() => billRequest<BillAnswer>(sessionId, "?quick=1").then((a) => { if (a.payment) setAnswer(a); }).catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [unpaid, sessionId]);

  if (!answer) return null;
  const { bill, payment, first } = answer;
  const card = answer.member?.state === "member" ? <MemberCard member={answer.member} keepsake={!!answer.keepsake} /> : null;
  const free = answer.member?.state === "member" && !!answer.member.bonus && !bill.total;
  if ((!answer.payHere && !payment) || (!bill.total && !free)) return card;
  const bonus = bill.extras.find((i) => i.bonus);
  const extras = bill.extras.reduce((sum, i) => sum + (i.bonus ? 0 : i.qty * i.price), 0);
  const session = bill.total - extras - (bonus?.price ?? 0);
  const row = "flex items-baseline justify-between gap-6 py-1 text-lg font-bold text-gray-700";

  const refresh = () => billRequest<BillAnswer>(sessionId).then(setAnswer).catch(() => {});

  return (
    <>
    <section data-kiosk-ui="surface" aria-label="Pembayaran" className="w-full rounded-3xl border-4 border-black bg-white px-8 py-6 [@media(max-height:950px)]:py-4 text-left text-black shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
      {session > 0 && <p className={row}><span>{bill.booking?.product ?? bill.items[0]?.name ?? "Sesi foto"}</span><span className="shrink-0 tabular-nums">{rupiah(session)}</span></p>}
      {extras > 0 && <p className={row}><span>{session > 0 ? "Tambahan" : "Add-on"}</span><span className="shrink-0 tabular-nums">{rupiah(extras)}</span></p>}
      {bonus && <p className={row}><span className="[overflow-wrap:anywhere]">{bonus.name}</span><span className="shrink-0 tabular-nums">{bonus.price < 0 ? `−${rupiah(-bonus.price)}` : "Gratis"}</span></p>}
      {bill.paid > 0 && <p className={row}><span>Sudah dibayar</span><span className="shrink-0 tabular-nums">−{rupiah(bill.paid)}</span></p>}
      <p data-kiosk-ui="divider" className="mt-2 flex items-baseline justify-between gap-6 border-t-4 border-dashed border-gray-300 pt-3 text-3xl font-black">
        <span>{payment ? "Lunas" : free ? "Gratis" : "Sisa bayar"}</span><span className="shrink-0 tabular-nums">{payment?.method ? `${PAY_LABELS[payment.method]} ${rupiah(payment.amount)}` : payment || free ? "" : rupiah(bill.due)}</span>
      </p>
      {!payment && (bill.due > 0 || (free && !bill.booking)) && (
        <button data-kiosk-ui="control" data-kiosk-tone="primary" type="button" onClick={() => setPaying(true)} className="mt-4 w-full cursor-pointer rounded-xl border-4 border-black bg-black px-8 py-4 [@media(max-height:950px)]:py-3 text-2xl font-bold text-white transition-colors hover:bg-white hover:text-black">Bayar ke staf</button>
      )}
      {payment && <button data-kiosk-ui="control" type="button" onClick={() => setPaying(true)} className="mt-4 w-full cursor-pointer rounded-xl border-2 border-black px-6 py-3 text-lg font-bold">Struk lagi</button>}
      {payment?.status === "refused" && <p role="alert" className="mt-4 text-base font-medium text-red-700">Panggil staf untuk mengecek notanya.</p>}
      {first && <button data-kiosk-ui="control" type="button" onClick={() => setPayingFirst(true)} className="mt-3 w-full cursor-pointer rounded-xl border-2 border-black px-6 py-3 text-lg font-bold">Sesi {first.time} belum dibayar · {rupiah(first.due)}</button>}
      {error && <p role="alert" className="mt-4 text-base font-medium text-red-700">{error}</p>}
      {paying && <SessionPayDialog session={sessionId} customerName={customerName} askPin onClose={() => setPaying(false)} onChange={setAnswer} />}
      {payingFirst && first && <SessionPayDialog session={first.id} customerName={first.name} askPin onClose={() => { setPayingFirst(false); void refresh(); }} onChange={() => {}} />}
    </section>
    {card}
    </>
  );
}
