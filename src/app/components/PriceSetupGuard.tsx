import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowRight, Tag } from "lucide-react";
import { usePricing } from "../../context/PricingContext";
import { useKioskTheme } from "../../context/KioskThemeContext";

const CHECK_EVERY_MS = 5_000;

/** A new studio has no prices yet (backend/starter.js): customers cannot start until staff filled them in. */
export function PriceSetupGuard() {
  const { pricing, refreshPricing } = usePricing();
  const { theme } = useKioskTheme();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const shown = pricing.needsPrices === true && pathname === "/" && !theme.freeEventMode;

  // The prices may be filled in from the Admin window or the owner panel.
  useEffect(() => {
    if (!shown) return;
    const timer = setInterval(() => void refreshPricing(), CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [shown]);

  if (!shown) return null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="price-setup-title" className="fixed inset-0 z-[9000] overflow-y-auto bg-[#0f0f11]/98 text-white flex flex-col items-center p-6 select-none font-['Manrope',sans-serif]">
      <div className="my-auto max-w-lg w-full bg-[#18181b] border border-white/10 rounded-2xl p-8 sm:p-10 text-center space-y-6">
        <div className="w-20 h-20 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
          <Tag size={36} />
        </div>
        <div className="space-y-2">
          <h1 id="price-setup-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight">Harga belum diisi</h1>
          <p className="text-sm text-neutral-400 leading-relaxed">Isi harga sesi foto dulu supaya customer bisa mulai. Bisa dari Admin di komputer ini atau dari panel owner.</p>
        </div>
        <button
          type="button"
          onClick={() => navigate("/admin/pricing")}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 bg-white text-[#171717] hover:bg-neutral-200 font-semibold text-sm rounded-xl transition-colors cursor-pointer"
        >
          <span>Buka Harga &amp; Paket</span>
          <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
