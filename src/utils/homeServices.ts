import type { ServicePricing } from "../types/pricing";
import type { WosetScene } from "../app/components/WosetArtwork";

/** A card on the home screen for a service of the booking web, next to Photo Studio and Photo Box. */
export interface HomeService {
  id: string;
  title: string;
  description: string;
  scene: Extract<WosetScene, "booth" | "frames">;
}

export function extraHomeServices(services: ServicePricing[] | undefined): HomeService[] {
  return (services ?? []).map((s) => ({
    id: s.id,
    title: s.name,
    description: s.kind !== "pasfoto" ? "Lanjut pilih dan cetak foto favoritmu." : s.sheets ? "Cetak pas foto dan terima softcopy-nya." : "Terima softcopy pas fotomu.",
    scene: s.kind === "pasfoto" ? "frames" : "booth",
  }));
}

/** Columns for this many service cards: two side by side as always, more in rows of three (four: two by two). */
export const homeGrid = (count: number) => (count === 3 || count > 4 ? "md:grid-cols-3" : "md:grid-cols-2");
