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

import { WosetHomeContent } from "../components/WosetHomeContent";
import { FALLBACK_STUDIO_NAME } from "../../utils/studioIdentity";

export function Home() {
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const { openPinModal, pinModalOpen, closePinModal } = useSecurity();
  const [cameraImportOpen, setCameraImportOpen] = useState(false);
  const footerShortcuts = ["pocip-vector", "woset-play", "riso-zine"].includes(theme.assetPack ?? "");

  useEffect(() => {
    clearSessionData();
    preloadGallery(200);
    const interval = setInterval(() => {
      preloadGallery(200);
    }, 5000);
    return () => clearInterval(interval);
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
      {theme.assetPack === "pocip-vector" ? <PocipVectorHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={serviceId => navigate("/people-count", { state: { serviceId } })} shortcuts={<HomeShortcuts inline />} /> : theme.assetPack === "studio-cats" ? <StudioCatsHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={serviceId => navigate("/people-count", { state: { serviceId } })} /> : theme.assetPack === "analog-archive" ? <AnalogArchiveHome theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={serviceId => navigate("/people-count", { state: { serviceId } })} /> : isIllustratedPack(theme.assetPack) ? <WosetHomeContent theme={theme} onStaffImport={() => setCameraImportOpen(true)} onSelectService={serviceId => navigate("/people-count", { state: { serviceId } })} shortcuts={<HomeShortcuts inline />} /> : (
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
              onClick={() =>
                navigate("/people-count", { state: { serviceId: service.id } })
              }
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

      {/* Secret Camera Import Modal */}
      <CameraImportModal
        isOpen={cameraImportOpen}
        onClose={() => setCameraImportOpen(false)}
      />

      {/* Shortcut pelanggan: Add-ons dan Pas Foto (pojok kiri bawah). Tema dengan footer
          (Pocip Vector, Woset/Riso) menaruhnya di kiri footer agar tidak menimpa teksnya. */}
      {!footerShortcuts && <HomeShortcuts />}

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
