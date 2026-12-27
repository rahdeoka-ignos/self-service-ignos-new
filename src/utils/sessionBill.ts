// Tagihan satu sesi dan struknya, untuk studio yang memakai web booking (backend/webBooking.js).
import { apiFetch } from "./api";
import { generateReceiptPdf, type ReceiptData } from "./generateReceiptPdf";
import { FALLBACK_STUDIO_NAME } from "./studioIdentity";
import { sessionPrintQuery } from "./sessionTracker";
import type { BillAnswer, PayMethod, SessionBill, SessionPayment, WebBooking } from "../types/booking";
import type { ServicePricing } from "../types/pricing";

const API = "http://localhost:5000";
export const PAY_LABELS: Record<PayMethod, string> = { cash: "Cash", qris: "QRIS", transfer: "Transfer" };
export const rupiah = (n: number) => "Rp " + (Number(n) || 0).toLocaleString("id-ID");

/** The answer of a bill route, or an error with the server's own words. */
export async function billRequest<T extends BillAnswer>(sessionId: string, action = "", body?: object): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`${API}/api/session-bill/${sessionId}${action && `/${action}`}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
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

export function paidReceipt(bill: SessionBill, payment: SessionPayment, customer: { name: string; phone?: string }, branding: any): ReceiptData {
  const paidAt = new Date(payment.paidAt);
  const items = [...bill.items, ...bill.extras].map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.price, total: i.qty * i.price }));
  return {
    invoiceNumber: payment.number,
    dateStr: paidAt.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }),
    timeStr: paidAt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
    customerName: customer.name || bill.booking?.name || "Pelanggan",
    customerPhone: customer.phone,
    notes: bill.booking ? `Booking jam ${bill.booking.time}` : undefined,
    items,
    subtotal: bill.total,
    total: bill.total,
    deposit: bill.paid || undefined,
    paymentMethod: payment.method,
    cashReceived: payment.method === "cash" ? payment.received ?? payment.amount : undefined,
    cashChange: payment.method === "cash" ? payment.change : undefined,
    studioName: branding?.receipt?.headerTitle || branding?.studioName || FALLBACK_STUDIO_NAME,
    studioTagline: branding?.receipt?.headerSub || branding?.tagline,
    studioAddress: [branding?.receipt?.addressLine1, branding?.receipt?.addressLine2].filter(Boolean).join(", ") || branding?.address,
    studioPhone: branding?.receipt?.phoneContact || branding?.phone,
    studioInstagram: branding?.instagram,
    footerNote: branding?.receipt?.footerNote,
  };
}

/** Sends the receipt to the receipt printer. `ownSession`: the customer's session on this screen (its folder on the print hub). False: this studio has no receipt printer. */
export async function printPaidReceipt(data: ReceiptData, ownSession: boolean): Promise<boolean> {
  const { blob } = await generateReceiptPdf(data);
  const form = new FormData();
  form.append("file", blob, `struk-${data.invoiceNumber.replace(/[^\w-]/g, "")}.pdf`);
  const res = await apiFetch(`${API}/api/save-print?label=struk&printProfile=struk${ownSession ? sessionPrintQuery() : ""}`, { method: "POST", body: form });
  const answer = await res.json().catch(() => null);
  if (!res.ok || !answer?.success) throw new Error(answer?.error || `Server kiosk menjawab HTTP ${res.status}.`);
  return answer.printStatus !== "skipped";
}
