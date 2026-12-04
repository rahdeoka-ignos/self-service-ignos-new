import type { PricingConfig } from "../types/pricing";

export type ServiceId = "photo-box" | "photo-studio";
export const SERVICE_LABELS: Record<ServiceId, string> = { "photo-box": "Photo Box", "photo-studio": "Photo Studio" };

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
