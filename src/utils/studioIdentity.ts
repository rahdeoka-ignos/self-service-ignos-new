// The studio's own name and socials for customer-facing text (white-label). Nothing here may carry
// a client's brand: a studio that has not filled Admin → Identitas Studio sees the neutral default.
import { DEFAULT_BRANDING } from "../types/branding";

export const FALLBACK_STUDIO_NAME = DEFAULT_BRANDING.studioName;

/** The first non-empty name, else the neutral default. */
export function studioNameOr(...names: Array<string | null | undefined>): string {
  for (const name of names) if (name && name.trim()) return name.trim();
  return FALLBACK_STUDIO_NAME;
}

/** First word for short phrases: "IGNOS STUDIO" → "Ignos", "Lumen Photo Lab" → "Lumen". */
export function shortStudioName(name: string | null | undefined): string {
  const first = (name || "").trim().split(/\s+/)[0] || "";
  if (!first) return "Studio";
  return first === first.toUpperCase() ? first[0] + first.slice(1).toLowerCase() : first;
}

/** Prefix for member numbers: "IGNOS STUDIO" → "IGNOS", "Lumen Photo Lab" → "LUMEN". */
export function memberCodePrefix(name: string | null | undefined): string {
  const first = ((name || "").trim().split(/\s+/)[0] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (first || "MEMBER").slice(0, 10);
}

/** "@x" → "@x", "x" → "@x", "" → "". */
export const handle = (value: string | null | undefined): string => {
  const v = (value || "").trim();
  return !v ? "" : v.startsWith("@") ? v : `@${v}`;
};

/** "instagram : @a  |  tiktok : @b  |  website : c.com", leaving out what the studio has not filled. */
export function socialLine(b: { instagram?: string; tiktok?: string; website?: string } | null | undefined): string {
  const site = (b?.website || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return [
    handle(b?.instagram) && `instagram : ${handle(b?.instagram)}`,
    handle(b?.tiktok) && `tiktok : ${handle(b?.tiktok)}`,
    site && `website : ${site}`,
  ].filter(Boolean).join("  |  ");
}

/** The Instagram handle customers are asked to tag: the WhatsApp tag, else the studio's Instagram. */
export function instagramTag(b: { instagram?: string; whatsapp?: { instagramTag?: string } } | null | undefined): string {
  return handle(b?.whatsapp?.instagramTag) || handle(b?.instagram);
}
