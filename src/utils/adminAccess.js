// Which admin pages each PIN opens. The server enforces the same split on the API
// (backend/security.js, staffRoutes); this file only decides what the admin UI shows.
export const STAFF_PAGES = ["/admin/message", "/admin/cashier", "/admin/printers", "/admin/print-history", "/admin/booths"];
/** Where a staff login lands: never the Dashboard, which shows the studio's sales. */
export const STAFF_HOME = "/admin/message";

export function canOpenAdminPage(role, pathname) {
  if (role !== "staff") return true;
  return STAFF_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
}

/** The page to open after a PIN login that was aimed at `target`. */
export function adminLandingPath(role, target = "/admin") {
  return canOpenAdminPage(role, target) ? target : STAFF_HOME;
}
