import { useNavigate } from "react-router";
import { ShoppingBag, IdCard } from "lucide-react";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { usePricing } from "../../context/PricingContext";
import { DEFAULT_PRICING } from "../../types/pricing";
import { addonsOnlyStartState, homeShortcuts } from "../../utils/homeShortcuts.js";
import { BrutalistButton } from "./BrutalistButton";

/**
 * Pojok kiri bawah Home: langsung ke Add-ons (sesi hanya add-on, tanpa harga sesi) atau Pas Foto.
 * Tampil menurut sakelar di Admin → Tema & Alur Kiosk dan add-on yang dijual (utils/homeShortcuts.js).
 */
export function HomeShortcuts({ inline = false }: { inline?: boolean }) {
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const { pricing } = usePricing();
  const addons = pricing?.addons && pricing.addons.length > 0 ? pricing.addons : DEFAULT_PRICING.addons;
  const show = homeShortcuts(theme, addons);
  if (!show.addons && !show.pasFoto) return null;

  const buttonClass = "min-h-14 !px-5 !py-3 !text-lg flex items-center gap-2.5 shadow-sm";
  return (
    // inline: di dalam footer tema (ikut alur halaman); selain itu menempel di pojok kiri bawah layar.
    <nav aria-label="Pintasan" className={inline ? "flex gap-3" : "fixed bottom-4 left-4 z-40 flex gap-3"}>
      {show.addons && (
        <BrutalistButton
          type="button"
          size="sm"
          variant="secondary"
          className={buttonClass}
          data-kiosk-ui="control"
          onClick={() => navigate("/add-ons", { state: addonsOnlyStartState() })}
        >
          <ShoppingBag size={22} strokeWidth={2.5} aria-hidden="true" />
          Add-ons
        </BrutalistButton>
      )}
      {show.pasFoto && (
        <BrutalistButton
          type="button"
          size="sm"
          variant="secondary"
          className={buttonClass}
          data-kiosk-ui="control"
          onClick={() => navigate("/pasfoto")}
        >
          <IdCard size={22} strokeWidth={2.5} aria-hidden="true" />
          Pas Foto
        </BrutalistButton>
      )}
    </nav>
  );
}
