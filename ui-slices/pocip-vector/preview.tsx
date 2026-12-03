import React from "react";
import { createRoot } from "react-dom/client";
import { PocipVectorHome } from "../../src/app/components/PocipVectorHome";
import { THEME_PRESETS } from "../../src/types/kioskTheme";
import { themeVariables } from "../../src/utils/kioskTheme";
import "../../src/styles/index.css";
const theme = { ...THEME_PRESETS["pocip-vector"], studioName: "POCIP STUDIO" };
function Preview() {
  const [selected, setSelected] = React.useState("");
  return <div data-kiosk-theme="active" data-kiosk-assets="pocip-vector" style={themeVariables(theme) as React.CSSProperties}>
    <div className="kiosk-screen min-h-screen p-6 md:p-8"><PocipVectorHome theme={theme} onStaffImport={() => {}} onSelectService={setSelected} /></div>
    {selected && <div role="dialog" aria-modal="true" aria-label="Preview pilihan layanan" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-5"><div className="woset-panel p-8 text-center"><p className="text-2xl font-semibold">{selected === "photo-studio" ? "Photo Studio" : "Photo Box"}</p><p className="mt-3">Preview tema. Di kiosk, pilihan ini melanjutkan ke jumlah orang.</p><button onClick={() => setSelected("")} className="mt-6 rounded-full bg-black px-7 py-3 text-white">Kembali ke preview</button></div></div>}
  </div>;
}
createRoot(document.getElementById("root")!).render(<Preview />);
