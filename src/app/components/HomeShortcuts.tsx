import { useNavigate } from "react-router";
import { ShoppingBag, IdCard } from "lucide-react";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { usePricing } from "../../context/PricingContext";
import { DEFAULT_PRICING } from "../../types/pricing";
import { addonsOnlyStartState, homeShortcuts } from "../../utils/homeShortcuts.js";

/**
 * Pojok kiri bawah Home: langsung ke Add-ons (sesi hanya add-on, tanpa harga sesi) atau Pas Foto.
 * Ikon samar seperti tombol kunci staf di pojok kanan bawah, supaya tidak mencolok.
 * Tampil menurut sakelar di Admin → Tema & Alur Kiosk dan add-on yang dijual (utils/homeShortcuts.js).
 */
export function HomeShortcuts() {
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const { pricing } = usePricing();
  const addons = pricing?.addons && pricing.addons.length > 0 ? pricing.addons : DEFAULT_PRICING.addons;
  const show = homeShortcuts(theme, addons);
  if (!show.addons && !show.pasFoto) return null;

  // Sama dengan tombol kunci staf di Home.tsx.
  const buttonClass = "p-2.5 rounded-full bg-black/5 hover:bg-black/10 text-neutral-400 hover:text-black transition-all cursor-pointer opacity-30 hover:opacity-100";
  return (
    <nav aria-label="Pintasan" className="fixed bottom-4 left-4 z-40 flex gap-2">
      {show.addons && (
        <button
          type="button"
          className={buttonClass}
          title="Add-ons"
          aria-label="Add-ons"
          onClick={() => navigate("/add-ons", { state: addonsOnlyStartState() })}
        >
          <ShoppingBag size={16} />
        </button>
      )}
      {show.pasFoto && (
        <button
          type="button"
          className={buttonClass}
          title="Pas Foto"
          aria-label="Pas Foto"
          onClick={() => navigate("/pasfoto")}
        >
          <IdCard size={16} />
        </button>
      )}
    </nav>
  );
}
