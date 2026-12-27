import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { apiFetch } from "../../utils/api";

const API = "http://localhost:5000";

/** `booking`: this kiosk reads the web's bookings, and payments taken here become its receipts. */
export type WebCashier = { site: string; booking?: boolean } | null;

/** Set when the studio records its money in the booking web's Kasir: the totals here are session values, not revenue. */
export function useWebCashier(): WebCashier {
  const [webCashier, setWebCashier] = useState<WebCashier>(null);
  useEffect(() => {
    apiFetch(`${API}/api/web-cashier`).then((res) => (res.ok ? res.json() : null)).then((data) => setWebCashier(data?.webCashier ?? null)).catch(() => {});
  }, []);
  return webCashier;
}

export function WebCashierNote({ webCashier, children }: { webCashier: WebCashier; children: string }) {
  if (!webCashier) return null;
  return (
    <p role="note" className="flex items-start gap-2.5 rounded-xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] px-4 py-3 text-[13px] leading-[1.7] text-[var(--admin-secondary,#c3c7ca)]">
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{children}{webCashier.site ? ` Alamatnya ${webCashier.site.replace(/^https?:\/\//, "")}.` : ""}</span>
    </p>
  );
}
