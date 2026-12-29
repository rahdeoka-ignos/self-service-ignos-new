import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { apiFetch } from "../../utils/api";

const API = "http://localhost:5000";

/** `booking`: this kiosk reads the web's bookings, and payments taken here become its receipts. `offline`: the web does not answer now. */
export type WebCashier = { site: string; booking?: boolean; offline?: boolean } | null;

/** `payments`: staff take the payments of today's sessions on this kiosk (server.js takesPayments). */
export interface CashierInfo { webCashier: WebCashier; payments: boolean }

/** Who records the money of this studio. Undefined until the server has answered. `every`: ask again after this many milliseconds. */
export function useCashier(every?: number): CashierInfo | undefined {
  const [info, setInfo] = useState<CashierInfo | undefined>(undefined);
  useEffect(() => {
    // A failed question keeps the last answer.
    const keep = (last?: CashierInfo) => last ?? { webCashier: null, payments: false };
    const ask = () => apiFetch(`${API}/api/web-cashier`).then((res) => (res.ok ? res.json() : null))
      .then((data) => setInfo((last) => (data ? { webCashier: data.webCashier ?? null, payments: data.payments === true } : keep(last)))).catch(() => setInfo(keep));
    void ask();
    if (!every) return;
    const timer = window.setInterval(ask, every);
    return () => window.clearInterval(timer);
  }, [every]);
  return info;
}

/**
 * Set when the studio records its money in the booking web's Kasir: the totals here are session values, not revenue.
 */
export const useWebCashier = (): WebCashier | undefined => useCashier()?.webCashier;

export function WebCashierNote({ webCashier, children }: { webCashier: WebCashier | undefined; children: string }) {
  if (!webCashier) return null;
  return (
    <p role="note" className="flex items-start gap-2.5 rounded-xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] px-4 py-3 text-[13px] leading-[1.7] text-[var(--admin-secondary,#c3c7ca)]">
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{children}{webCashier.site ? ` Alamatnya ${webCashier.site.replace(/^https?:\/\//, "")}.` : ""}</span>
    </p>
  );
}
