// Kirim ke booth: the customer screen tells this computer's server where it is (Home or inside a
// session), on every screen change and every 30 s. The booth passes it to the print hub, so the
// cashier sees "Booth 2 sedang dipakai" before replacing that booth's gallery.
import { useEffect } from "react";
import { useLocation } from "react-router";

const REPORT_EVERY_MS = 30_000;

function report(path: string) {
  fetch("http://localhost:5000/api/kiosk/screen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }).catch(() => { /* server restarting: the next report catches up */ });
}

export function ScreenPresence() {
  const { pathname } = useLocation();
  useEffect(() => {
    report(pathname);
    const timer = setInterval(() => report(window.location.pathname), REPORT_EVERY_MS);
    return () => clearInterval(timer);
  }, [pathname]);
  return null;
}
