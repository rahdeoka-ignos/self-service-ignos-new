import type { ReactNode } from "react";
import type { KioskThemeConfig } from "../../types/kioskTheme";
import { WosetArtwork } from "./WosetArtwork";

/** Service choices take center stage; the whole card is a touch target. */
export function PocipVectorHome({ theme, onStaffImport, onSelectService, shortcuts }: {
  theme: KioskThemeConfig;
  onStaffImport: () => void;
  onSelectService: (service: string) => void;
  /** Shortcut Add-ons / Pas Foto, di kiri footer supaya tidak menimpa teksnya. */
  shortcuts?: ReactNode;
}) {
  return (
    <div className="vector-home mx-auto flex min-h-[calc(100dvh-64px)] w-full max-w-[1320px] flex-col px-1 py-2 md:px-5">
      <header className="flex items-center justify-between gap-5 px-2 py-3">
        <div onDoubleClick={onStaffImport} title={theme.studioName} className="cursor-default select-none">
          {theme.logoUrl ? <img src={theme.logoUrl} alt={theme.studioName} className="h-10 max-w-[180px] object-contain" /> : <span className="text-[18px] font-bold tracking-tight">{theme.studioName}</span>}
        </div>
        <span className="text-[11px] font-medium uppercase tracking-[.14em] opacity-60">Pocip Vector / Self service</span>
      </header>
      <div className="flex flex-1 flex-col justify-center py-6 md:py-9">
        <div className="mx-auto mb-7 max-w-[760px] text-center md:mb-9">
          <h1 className="vector-home-title">{theme.homeHeadline}</h1>
          <p className="mx-auto mt-3 max-w-[600px] text-[15px] leading-6 opacity-65">{theme.homeSubheadline}</p>
        </div>
        <section aria-label="Pilih asal sesi foto" className="mx-auto grid w-full max-w-[1120px] gap-5 md:grid-cols-2 md:gap-7">
          {([
            { id: "photo-studio", scene: "studio", title: "Photo Studio", description: "Sudah foto di self photo studio? Pilih, susun, dan cetak hasil favoritmu." },
            { id: "photo-box", scene: "booth", title: "Photo Box", description: "Selesai sesi photo box? Lanjutkan memilih dan mencetak kenanganmu." },
          ] as const).map(item => <button key={item.id} type="button" aria-label={item.title} onClick={() => onSelectService(item.id)} className="vector-service vector-paper group flex w-full cursor-pointer flex-col overflow-hidden rounded-[32px] border-2 border-transparent bg-[var(--kiosk-card-bg)] p-3 text-center text-[var(--kiosk-text)] transition-colors hover:border-[var(--kiosk-primary)] focus-visible:border-[var(--kiosk-primary)] motion-reduce:transition-none md:p-4">
            <span className="flex w-full items-center justify-center overflow-hidden rounded-[22px] bg-[var(--kiosk-accent)] px-5 pt-3">
              <WosetArtwork scene={item.scene} pack="pocip-vector" className="h-[clamp(180px,28dvh,300px)] w-full max-w-[380px] shrink-0" />
            </span>
            <span className="flex w-full flex-1 flex-col items-center px-4 pb-4 pt-5 md:pb-5 md:pt-6">
              <span className="text-[34px] font-bold leading-tight tracking-[-.045em] md:text-[42px]">{item.title}</span>
              <span className="mt-3 max-w-[340px] text-[14px] leading-6 opacity-65">{item.description}</span>
              <span className="mt-6 inline-flex min-h-12 w-full max-w-[260px] items-center justify-center rounded-full bg-[var(--kiosk-primary)] px-7 py-3 text-[15px] font-semibold text-[var(--kiosk-primary-text)]">Pilih {item.title}</span>
            </span>
          </button>)}
        </section>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 px-2 pb-1 pt-3 text-[11px]"><div className="flex flex-wrap items-center gap-4">{shortcuts}<span className="opacity-55">Pilih template &middot; Susun foto &middot; Cetak kenangan</span></div><span className="opacity-55">Good photos deserve a good home.</span></footer>
    </div>
  );
}
