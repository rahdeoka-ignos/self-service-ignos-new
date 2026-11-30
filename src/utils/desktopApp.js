// The desktop app (Electron) blocks outside links in the customer's kiosk window so customers
// cannot leave the kiosk (see electron/main.cjs). Buttons that would open such a link are hidden or
// replaced there; in a normal browser and in the Admin/Kasir window they stay as they are.

/** True in the desktop app's kiosk window (not its admin window, not a normal browser). */
export function inDesktopKiosk(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  pathname = typeof location === "undefined" ? "/" : location.pathname,
) {
  return /\bElectron\//.test(userAgent) && !pathname.startsWith("/admin");
}
