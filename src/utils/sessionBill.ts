// Tagihan satu sesi dan struknya (backend/webBooking.js).
import { apiFetch } from "./api";
import { generateReceiptPdf, type ReceiptData } from "./generateReceiptPdf";
import { FALLBACK_STUDIO_NAME } from "./studioIdentity";
import { sessionPrintQuery } from "./sessionTracker";
import { maskPhone } from "./sessionFinish";
import type { BillAnswer, PayMethod, SessionBill, SessionPayment, WebBooking } from "../types/booking";
import type { ServicePricing } from "../types/pricing";

const API = "http://localhost:5000";
export const PAY_LABELS: Record<PayMethod, string> = { cash: "Cash", qris: "QRIS", transfer: "Transfer" };
export const rupiah = (n: number) => "Rp " + (Number(n) || 0).toLocaleString("id-ID");

/** A session of this computer, or with `booth` (its hostname) one that the cashier opens on a booth. */
export type BillRef = string | { id: string; booth?: { id: string } };
const billUrl = (ref: BillRef) => typeof ref === "string" || !ref.booth
  ? `${API}/api/session-bill/${typeof ref === "string" ? ref : ref.id}`
  : `${API}/api/booth-bill/${encodeURIComponent(ref.booth.id)}/${ref.id}`;

/** The answer of a bill route, or an error with the server's own words. */
export async function billRequest<T extends BillAnswer>(session: BillRef, action = "", body?: object): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`${billUrl(session)}${action && (action[0] === "?" ? action : `/${action}`)}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  } catch {
    throw new Error("Server kiosk tidak menjawab. Coba lagi.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error || `Server kiosk menjawab HTTP ${res.status}.`);
  return data;
}

/** The service a booked customer gets, whatever card is tapped on the home screen. */
export function bookedServiceId(booking: WebBooking, services: ServicePricing[] | undefined, tapped: string): string {
  const kindOf = (id: string) => services?.find((s) => s.id === id)?.kind === "pasfoto" ? "pasfoto" : "photo";
  const known = booking.kioskService && (["photo-box", "photo-studio"].includes(booking.kioskService) || services?.some((s) => s.id === booking.kioskService));
  if (known && kindOf(booking.kioskService!) === booking.kind) return booking.kioskService!;
  if (kindOf(tapped) === booking.kind) return tapped;
  return booking.kind === "photo" ? "photo-box" : services?.find((s) => s.kind === "pasfoto")?.id ?? tapped;
}

/** The receipt of a session. `payment` null: a studio that does not take payments on the kiosk; `number` is then its own. */
function receiptOf(bill: SessionBill, payment: SessionPayment | null, number: string, customer: { name: string; phone?: string }, branding: any): ReceiptData {
  const paidAt = payment ? new Date(payment.paidAt) : new Date();
  const items = [...bill.items, ...bill.extras].map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.price, total: i.qty * i.price }));
  return {
    invoiceNumber: number,
    dateStr: paidAt.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }),
    timeStr: paidAt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
    customerName: customer.name || bill.booking?.name || "Pelanggan",
    customerPhone: customer.phone,
    notes: bill.booking ? `Booking jam ${bill.booking.time}` : bill.extraOf ? `Tambahan sesi jam ${bill.extraOf.time}` : undefined,
    items,
    subtotal: bill.total,
    total: bill.total,
    deposit: bill.paid || undefined,
    unpaid: !payment,
    paymentMethod: payment?.method ?? null,
    cashReceived: payment?.method === "cash" ? payment.received ?? payment.amount : undefined,
    cashChange: payment?.method === "cash" ? payment.change : undefined,
    studioName: branding?.receipt?.headerTitle || branding?.studioName || FALLBACK_STUDIO_NAME,
    studioTagline: branding?.receipt?.headerSub || branding?.tagline,
    studioAddress: [branding?.receipt?.addressLine1, branding?.receipt?.addressLine2].filter(Boolean).join(", ") || branding?.address,
    studioPhone: branding?.receipt?.phoneContact || branding?.phone,
    studioInstagram: branding?.instagram,
    footerNote: branding?.receipt?.footerNote,
  };
}

export const paidReceipt = (bill: SessionBill, payment: SessionPayment, customer: { name: string; phone?: string }, branding: any) =>
  receiptOf(bill, payment, payment.number, customer, branding);

/** Same receipt without "LUNAS", for a studio whose kiosk does not know about payments. */
export const unpaidReceipt = (sessionId: string, bill: SessionBill, customer: { name: string; phone?: string }, branding: any) =>
  receiptOf(bill, null, sessionId.slice(0, 14).toUpperCase(), customer, branding);

/** Puts the receipt in the customer's Drive folder. Whoever has the link opens it, so the phone number is masked. */
export async function sendReceiptToDrive(session: BillRef, data: ReceiptData): Promise<void> {
  try {
    const { blob, blobUrl } = await generateReceiptPdf({ ...data, customerPhone: data.customerPhone && maskPhone(data.customerPhone) });
    URL.revokeObjectURL(blobUrl);
    const res = await apiFetch(`${billUrl(session)}/receipt`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: blob });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `HTTP ${res.status}`);
  } catch (err) {
    // Paying and printing go on without it; opening the bill again sends it again.
    console.error("Struk belum tersimpan untuk Google Drive:", err);
  }
}

/** Sends the receipt to the receipt printer. `ownSession`: the customer's session on this screen (its folder on the print hub). False: this studio has no receipt printer. */
export async function printPaidReceipt(data: ReceiptData, ownSession: boolean): Promise<boolean> {
  const { blob } = await generateReceiptPdf(data);
  const form = new FormData();
  form.append("file", blob, `struk-${data.invoiceNumber.replace(/[^\w-]/g, "")}.pdf`);
  const res = await apiFetch(`${API}/api/save-print?label=struk&printProfile=struk&receipt=1${ownSession ? sessionPrintQuery() : ""}`, { method: "POST", body: form });
  const answer = await res.json().catch(() => null);
  if (!res.ok || !answer?.success) throw new Error(answer?.error || `Server kiosk menjawab HTTP ${res.status}.`);
  return answer.printStatus !== "skipped";
}
