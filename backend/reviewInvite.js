/**
 * Ajakan ulasan: after the session, a QR on the last screen and/or a line under the WhatsApp message
 * with the softcopy link. Set by the owner (Identitas Studio, `branding.reviewInvite`), off at first.
 * Google forbids rewards for a review, asking for a rating, and asking only happy customers: every
 * customer gets the same invitation, and nothing depends on whether they wrote one.
 * No Node imports here: the screens use this file too.
 */
export const REVIEW_TEXT_MAX = 120;
export const REVIEW_TEXT = "Ceritakan pengalamanmu di Google ya kak.";

export function normalizeReviewInvite(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  return {
    screen: v.screen === true,
    message: v.message === true,
    text: String(v.text ?? "").replace(/\s+/g, " ").trim().slice(0, REVIEW_TEXT_MAX),
  };
}

/** What to show at one place ("screen" or "message"), or null: switched off, or no link for this branch. */
export function reviewInviteAt(branding, place) {
  const invite = normalizeReviewInvite(branding?.reviewInvite);
  const url = String(branding?.reviewUrl || "").trim();
  return invite[place] && url ? { text: invite.text || REVIEW_TEXT, url } : null;
}
