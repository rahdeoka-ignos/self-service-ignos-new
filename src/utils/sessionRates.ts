import type { PricingConfig, ServicePricing } from "../types/pricing";

/** "photo-box", "photo-studio", or the id of a service of the booking web (pricing.services). */
export type ServiceId = string;
export const SERVICE_LABELS: Record<string, string> = { "photo-box": "Photo Box", "photo-studio": "Photo Studio" };

export const isServiceId = (v: unknown): v is ServiceId => typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,79}$/u.test(v);

/** The booking web's service with this id, or undefined for Photo Box and Photo Studio. */
export function findService(services: ServicePricing[] | undefined, serviceId: string | null | undefined): ServicePricing | undefined {
  return (services ?? []).find((s) => s.id === serviceId);
}

/** Every service this kiosk sells with its price, Photo Box first (cashier page). */
export function soldServices(pricing: PricingConfig): { id: ServiceId; name: string; rates: SessionRates }[] {
  return [
    ...["photo-box", "photo-studio"].map((id) => ({ id, name: SERVICE_LABELS[id], rates: sessionRates(pricing.session, id) })),
    ...(pricing.services ?? []).map((s) => ({ id: s.id, name: s.name, rates: s })),
  ];
}

type SoldSession = { addonsOnly?: boolean; extraOf?: string; extraOfTime?: string; coupleMode?: boolean; peopleCount?: number; serviceName?: string; softcopyType?: string; makeStory?: boolean };

/** "Tambahan sesi 14.32", "Hanya Add-on", "Couple Mode", "3 Orang", "Polkadot · 2 Orang". */
export function sessionLabel(s: SoldSession): string {
  if (s.extraOf) return `Tambahan sesi ${s.extraOfTime ?? ""}`.trim();
  if (s.addonsOnly) return "Hanya Add-on";
  return [s.serviceName, s.coupleMode ? "Couple Mode" : `${s.peopleCount} Orang`].filter(Boolean).join(" · ");
}

/** Softcopy that is neither the free Story one nor a paid one: not offered, or part of the package. */
export function fixedSoftcopy(s: SoldSession): string | null {
  return s.addonsOnly ? "Tanpa softcopy" : s.softcopyType === "included" ? "Termasuk paket" : null;
}

export interface SessionRates {
  basePrice: number;
  includedPeople: number;
  extraPersonPrice: number;
}

const has = (v: unknown) => v !== undefined && v !== null && v !== "";

/** What a session of this service costs. Same rule as backend/pricing.js sessionRates. */
export function sessionRates(session: Partial<PricingConfig["session"]> | undefined, serviceId: string | undefined): SessionRates {
  const s = session || {};
  const box = {
    basePrice: Number(s.basePrice ?? 50000),
    includedPeople: Number(s.includedPeople ?? 2),
    extraPersonPrice: Number(s.extraPersonPrice ?? 15000),
  };
  if (serviceId !== "photo-studio") return box;
  return {
    basePrice: has(s.studioBasePrice) ? Number(s.studioBasePrice) : box.basePrice,
    includedPeople: has(s.studioIncludedPeople) ? Number(s.studioIncludedPeople) : box.includedPeople,
    extraPersonPrice: has(s.studioExtraPersonPrice) ? Number(s.studioExtraPersonPrice) : box.extraPersonPrice,
  };
}
