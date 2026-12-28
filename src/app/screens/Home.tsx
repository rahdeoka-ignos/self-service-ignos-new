import { PocipVectorHome } from "../components/PocipVectorHome";
import { StudioCatsHome } from "../components/StudioCatsHome";
import { AnalogArchiveHome } from "../components/AnalogArchiveHome";
import { isIllustratedPack } from "../../utils/illustratedTheme";
import { clearSessionData } from "../../utils/sessionTracker";
import { useNavigate } from "react-router";
import { Camera, Users, Lock } from "lucide-react";
import { BrutalistCard } from "../components/BrutalistCard";
import { useEffect, useState } from "react";
import { BrutalistButton } from "../components/BrutalistButton";
import { preloadGallery } from "../../utils/photoPreloader";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { useSecurity } from "../../context/SecurityContext";
import { CameraImportModal } from "../components/CameraImportModal";
import { AdminPinModal } from "../components/AdminPinModal";
import { HomeShortcuts } from "../components/HomeShortcuts";
import { HomeChoiceDialog } from "../components/HomeChoiceDialog";

import { WosetHomeContent } from "../components/WosetHomeContent";
import { FALLBACK_STUDIO_NAME } from "../../utils/studioIdentity";
import { usePricing } from "../../context/PricingContext";
import { findService, sessionRates } from "../../utils/sessionRates";
import { pasFotoForSale, serviceChoices } from "../../utils/homeShortcuts.js";
import { startPasFoto } from "../../utils/startPasFoto";
import type { ServicePricing } from "../../types/pricing";
import type { WebBooking } from "../../types/booking";
import { bookedServiceId } from "../../utils/sessionBill";

export function Home() {
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const { openPinModal, pinModalOpen, closePinModal } = useSecurity();
  const [cameraImportOpen, setCameraImportOpen] = useState(false);
  const { pricing, formatPrice } = usePricing();
  const price = (amount: number) => (theme.freeEventMode ? undefined : formatPrice(amount));
  // The card tapped, when the branch sells more kinds of it (Photo Box: also Polkadot, Photobox Large).
  const [choosing, setChoosing] = useState<{ id: string; title: string } | null>(null);
  // Pas Foto without printing goes straight to the receipt, so a wrong tap is caught first.
  const [confirmService, setConfirmService] = useState<ServicePricing | null>(null);

  // The booking staff picked when importing these photos: either card starts what was booked.
  const [booking, setBooking] = useState<WebBooking | null>(null);

  const selectService = (tapped: string) => {
    const serviceId = booking ? bookedServiceId(booking, pricing.services, tapped) : tapped;
    const service = findService(pricing.services, serviceId);
    if (service?.kind !== "pasfoto") navigate("/people-count", { state: { serviceId, ...(booking ? { booked: { people: booking.people, maxPeople: booking.maxPeople } } : {}) } });
    else if (service.sheets) void startPasFoto(service, navigate);
    else setConfirmService(service);
  };
  const selectCard = (id: string) => {
    const card = services.find((s) => s.id === id);
    if (card && !booking && serviceChoices(pricing.services, id).length) setChoosing(card);
    else selectService(id);
  };
  // For a booked customer only the Pas Foto that was booked, if any.
  const pasFoto: ServicePricing[] = pasFotoForSale(theme, pricing.services).filter((s: ServicePricing) => !booking || bookedServiceId(booking, pricing.services, s.id) === s.id);
  const choices = (card: { id: string; title: string }) => [
    { id: card.id, name: card.title, ...sessionRates(pricing.session, card.id) },
    ...(serviceChoices(pricing.services, card.id) as ServicePricing[]),
  ].map((s) => ({ id: s.id, name: s.name, detail: `Untuk ${s.includedPeople} orang`, price: price(s.basePrice) }));

  useEffect(() => {
    clearSessionData();
    let alive = true;
    const look = () => {
      preloadGallery(200);
      fetch("http://localhost:5000/api/current-customer").then((r) => r.json()).then((c) => { if (alive) setBooking(c?.booking ?? null); }).catch(() => {});
    };
    look();
    const interval = setInterval(look, 5000);
    return () => { alive = false; clearInterval(interval); };
  }, []);

  const services = [
    {
      id: "photo-studio",
      title: "Photo Studio",
      subtitle: "Professional photo sessions with our expert photographers",
      icon: Camera,
    },
    {
      id: "photo-box",
      title: "Photo Box",
      subtitle: "Self-service fun photo box with instant prints",
      icon: Users,
    },
  ];

  return (
    <div className={`kiosk-screen min-h-screen bg-gray-100 flex items-center justify-center ${(theme.assetPack === "studio-cats" || theme.assetPack === "analog-archive") ? "p-0" : "p-6 md:p-8"}`}>
      {theme.assetPack === "pocip-vector" ? <PocipVectorHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={selectCard} /> : theme.assetPack === "studio-cats" ? <StudioCatsHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={selectCard} /> : theme.assetPack === "analog-archive" ? <AnalogArchiveHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={selectCard} /> : isIllustratedPack(theme.assetPack) ? <WosetHomeContent theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={selectCard} /> : (
      <div className="max-w-7xl w-full">
        {/* Secret Double Click Trigger for Staff */}
        <div
          onDoubleClick={() => setCameraImportOpen(true)}
          className="text-center mb-16 cursor-default select-none"
          title={theme.studioName || FALLBACK_STUDIO_NAME}
        >
          {theme.logoUrl && (
            <img
              src={theme.logoUrl}
              alt={theme.studioName}
              className="h-16 mx-auto mb-5 object-contain"
            />
          )}
          <h1 className="text-7xl font-bold mb-6 tracking-tight">
            {theme.studioName || FALLBACK_STUDIO_NAME}
          </h1>
          <p className="text-3xl opacity-80">
            {theme.homeHeadline || "Kamu Habis Fotoan Dimana?"}
          </p>
          {theme.homeSubheadline && (
            <p className="text-xl opacity-60 mt-2">
              {theme.homeSubheadline}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-12 max-w-5xl mx-auto">
          {services.map((service) => (
            <BrutalistCard data-kiosk-ui="surface"
              key={service.id}
              interactive
              onClick={() => selectCard(service.id)}
              className="cursor-pointer flex flex-col items-center justify-center text-center p-12 min-h-[400px] hover:scale-105"
            >
              <div data-kiosk-ui="icon" className="w-32 h-32 kiosk-icon bg-black rounded-full flex items-center justify-center mb-8 border-4 border-black">
                <service.icon
                  size={64}
                  className="text-white"
                  strokeWidth={3}
                />
              </div>
              <h2 className="text-4xl font-bold mb-4">{service.title}</h2>
              <BrutalistButton size="sm">Yuk Lanjut</BrutalistButton>
            </BrutalistCard>
          ))}
        </div>
      </div>

      )}

      {booking && (
        <p role="status" className="pointer-events-none fixed bottom-4 left-1/2 z-30 max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-white px-5 py-2 text-base font-bold text-black shadow-[0_2px_12px_rgba(0,0,0,0.18)]">
          Booking {booking.name} · {booking.product} · {booking.time}
        </p>
      )}

      {choosing && (
        <HomeChoiceDialog
          title={`${choosing.title} yang mana?`}
          choices={choices(choosing)}
          onPick={(id) => { setChoosing(null); selectService(id); }}
          onClose={() => setChoosing(null)}
        />
      )}

      {confirmService && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6" role="dialog" aria-modal="true" aria-labelledby="confirm-service">
          <div data-kiosk-ui="dialog" className="bg-white p-10 rounded-xl border-4 border-black max-w-xl w-full text-center">
            <h2 id="confirm-service" className="text-3xl font-bold mb-3">{confirmService.name}</h2>
            {!theme.freeEventMode && <p className="text-3xl font-bold mb-3">{formatPrice(booking ? booking.total : confirmService.basePrice)}</p>}
            <p className="text-xl opacity-70 mb-8">Semua foto di sesi ini dikirim sebagai softcopy, lalu struknya dicetak.</p>
            <div className="flex gap-4">
              <BrutalistButton className="w-full" variant="outline" onClick={() => setConfirmService(null)}>Kembali</BrutalistButton>
              <BrutalistButton className="w-full" onClick={() => { const s = confirmService; setConfirmService(null); void startPasFoto(s, navigate); }}>Lanjut</BrutalistButton>
            </div>
          </div>
        </div>
      )}

      {/* Secret Camera Import Modal */}
      <CameraImportModal
        isOpen={cameraImportOpen}
        onClose={() => setCameraImportOpen(false)}
      />

      {/* Menu Add-ons dan Pas Foto: ikon samar di pojok kiri bawah, seperti tombol kunci staf */}
      <HomeShortcuts pasFoto={pasFoto} onPickService={selectService} />

      {/* Discreet Staff Portal Trigger */}
      <div className="fixed bottom-4 right-4 z-40">
        <button
          type="button"
          onClick={() => openPinModal("/admin")}
          className="p-2.5 rounded-full bg-black/5 hover:bg-black/10 text-neutral-400 hover:text-black transition-all cursor-pointer opacity-30 hover:opacity-100"
          title="Staff Portal (Admin)"
        >
          <Lock size={16} />
        </button>
      </div>

      {/* Admin PIN Keypad Modal */}
      <AdminPinModal
        isOpen={pinModalOpen}
        onClose={closePinModal}
        targetPath="/admin"
      />
    </div>
  );
}
