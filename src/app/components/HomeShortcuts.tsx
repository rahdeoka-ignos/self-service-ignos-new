import { useState } from "react";
import { useNavigate } from "react-router";
import { LayoutGrid } from "lucide-react";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { usePricing } from "../../context/PricingContext";
import { DEFAULT_PRICING, type ServicePricing } from "../../types/pricing";
import { addonsOnlyStartState, homeShortcuts } from "../../utils/homeShortcuts.js";
import { CustomerExtraDialog } from "./CustomerExtraDialog";
import { HomeChoiceDialog, type HomeChoice } from "./HomeChoiceDialog";

/**
 * Pojok kiri bawah Home: satu ikon samar (seperti tombol kunci staf di pojok kanan bawah) yang membuka
 * menu Add-ons (sesi hanya add-on, tanpa harga sesi), Pas Foto, dan Tambahan customer (staf). Isinya menurut sakelar di
 * Admin → Tema & Alur Kiosk, add-on yang dijual, dan Pas Foto dari web booking (utils/homeShortcuts.js).
 */
export function HomeShortcuts({ pasFoto, onPickService }: {
  /** Pas Foto yang dijual sekarang. */
  pasFoto: ServicePricing[];
  onPickService: (serviceId: string) => void;
}) {
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const { pricing, formatPrice } = usePricing();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const addons = pricing?.addons && pricing.addons.length > 0 ? pricing.addons : DEFAULT_PRICING.addons;
  const show = homeShortcuts(theme, addons, pricing.services);
  const choices: HomeChoice[] = [
    ...(show.addons ? [{ id: "add-ons", name: "Add-ons", detail: "Gantungan kunci, bingkai, dan tambahan lain tanpa sesi foto." }] : []),
    ...pasFoto.map((s) => ({
      id: s.id, name: s.name, detail: s.sheets ? "Cetak pas foto dan terima softcopy-nya." : "Pilih ukuran dan foto, lalu terima softcopy-nya.",
      price: theme.freeEventMode ? undefined : formatPrice(s.basePrice),
    })),
    ...(show.pasFoto ? [{ id: "pas-foto", name: "Pas Foto", detail: "Pilih ukuran, lalu cetak pas fotomu." }] : []),
    ...(show.extra ? [{ id: "extra", name: "Tambahan customer", detail: "Untuk yang sesinya sudah selesai. Dibuka staf." }] : []),
  ];
  if (!choices.length) return null;

  const pick = (id: string) => {
    setOpen(false);
    if (id === "extra") setAdding(true);
    else if (id === "add-ons") navigate("/add-ons", { state: addonsOnlyStartState() });
    else if (id === "pas-foto") navigate("/pasfoto");
    else onPickService(id);
  };

  return (
    <>
      <nav aria-label="Menu lain" className="fixed bottom-4 left-4 z-40">
        {/* Sama dengan tombol kunci staf di Home.tsx. */}
        <button
          type="button"
          className="p-2.5 rounded-full bg-black/5 hover:bg-black/10 text-neutral-400 hover:text-black transition-all cursor-pointer opacity-30 hover:opacity-100"
          title="Menu lain"
          aria-label="Menu lain"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <LayoutGrid size={16} />
        </button>
      </nav>
      {open && <HomeChoiceDialog title="Menu lain" choices={choices} onPick={pick} onClose={() => setOpen(false)} />}
      {adding && <CustomerExtraDialog onClose={() => setAdding(false)} />}
    </>
  );
}
