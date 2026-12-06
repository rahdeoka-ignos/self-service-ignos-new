// Gallery photos drawn onto a print sheet are loaded from /print-photos/ instead of /photos/:
// the server hands the canvas a plain sRGB copy when the original is CMYK, Adobe RGB, Display P3, …
// (backend/printColor.js). Other images (templates, overlays, blob: URLs) are left alone.
export function printPhotoUrl(src) {
  if (typeof src !== "string") return src;
  const match = src.match(/^((?:https?:\/\/[^/]+)?)\/photos\/([^/?#]+)$/);
  return match ? `${match[1]}/print-photos/${match[2]}` : src;
}
