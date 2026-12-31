/**
 * The 8 characters of a member card: from its QR (the link to the card), a USB scanner, or typed by staff.
 * Same rules as the web cashier (studio-card-scan.js). Null: not a member card.
 * @param {string} text
 * @returns {string | null}
 */
export function memberCodeFrom(text) {
  const value = String(text ?? "").trim();
  const link = value.match(/\/m\/([a-z0-9]{8})(?:[/?#]|$)/i);
  if (link) return link[1].toUpperCase();
  const typed = value.replace(/[\s-]/g, "");
  return /^[a-z0-9]{8}$/i.test(typed) ? typed.toUpperCase() : null;
}
