import { isIllustratedPack } from "../../utils/illustratedTheme";
import type { KioskThemeConfig } from "../../types/kioskTheme";
import { shortStudioName } from "../../utils/studioIdentity";
import { WosetChoiceCard } from "./WosetChoiceCard";
import { WosetArtwork } from "./WosetArtwork";
import { homeGrid, type HomeService } from "../../utils/homeServices";

export function WosetHomeContent({ theme, extras = [], onSelectService, onStaffImport }: {
  theme: KioskThemeConfig;
  extras?: HomeService[];
  onSelectService: (service: string) => void;
  onStaffImport: () => void;
}) {
  const artPack = isIllustratedPack(theme.assetPack) ? theme.assetPack : undefined;
  const riso = theme.assetPack === "riso-zine";
  const shortName = shortStudioName(theme.studioName);
  return (
    <div className="illustrated-home mx-auto flex min-h-[calc(100dvh-48px)] w-full max-w-[1280px] md:min-h-[calc(100dvh-64px)] flex-col">
      <header className="flex items-center justify-between gap-4 text-sm">
        <span className="hidden sm:block">{riso ? "Edisi hari ini: cerita kamu." : "Ruang kecil untuk cerita kamu."}</span>
        <div onDoubleClick={onStaffImport} title={theme.studioName} className="select-none text-center sm:absolute sm:left-1/2 sm:-translate-x-1/2">
          {theme.logoUrl ? <img src={theme.logoUrl} alt={theme.studioName} className="mx-auto h-12 max-w-[200px] object-contain" /> : <p className="font-['Gaegu',cursive] text-[32px] font-bold leading-none tracking-[-1px]">{theme.studioName}</p>}
        </div>
        <span className="ml-auto inline-flex items-center gap-2"><span className="size-2 rounded-full bg-[#466856]" />Self service</span>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center pb-6 pt-10 text-center">
        <p className="mb-2 text-xs uppercase tracking-[0.2em]">{riso ? `${shortName} Photo Club / Vol. 01` : `Selamat datang di dunia ${shortName}`}</p>
        <h1 className="woset-display max-w-[780px] text-[42px] font-bold leading-[1.05] sm:text-[60px]">{theme.homeHeadline}</h1>
        <p className="mt-3 max-w-[560px] text-[15px] leading-6 opacity-75">{theme.homeSubheadline}</p>
        <WosetArtwork scene="welcome" pack={artPack} className={`mt-3 w-full max-w-[760px] ${extras.length ? "h-[min(18vh,190px)] min-h-[110px]" : "h-[min(34vh,340px)] min-h-[190px]"}`} />
      </div>

      <div className={`grid gap-4 pb-3 ${homeGrid(2 + extras.length)} ${extras.length ? "" : "md:gap-6"}`}>
        {[
          { id: "photo-studio", scene: "studio" as const, title: "Photo Studio", detail: "Sudah foto di studio? Lanjut pilih dan susun kenanganmu.", label: riso ? "01 / Studio session" : "Teman cerita pertama" },
          { id: "photo-box", scene: "booth" as const, title: "Photo Box", detail: "Main bareng, pilih foto favorit, lalu bawa pulang ceritanya.", label: riso ? "02 / Photo box" : "Teman cerita kedua" },
          ...extras.map((s, i) => ({ id: s.id, scene: s.scene, title: s.title, detail: s.description, label: riso ? `${String(i + 3).padStart(2, "0")} / Studio menu` : "Layanan studio" })),
        ].map(service => (
          <WosetChoiceCard pack={artPack} key={service.id} scene={service.scene} title={service.title} description={service.detail} eyebrow={service.label} tone={service.scene === "booth" ? "green" : "blue"} onClick={() => onSelectService(service.id)} />
        ))}
      </div>
      <footer className="flex items-center justify-between gap-4 py-3 text-[11px] opacity-60"><span>Pilih layanan untuk memulai.</span><span>{riso ? "Satu sesi. Banyak cerita." : "Foto. Main. Simpan cerita."}</span></footer>
    </div>
  );
}
