// Kirim ke booth: the customer screen tells this computer's server where it is (Home or inside a
// session), on every screen change and every 30 s. The booth passes it to the print hub, so the
// cashier sees "Booth 2 sedang dipakai" before replacing that booth's gallery. "Kosongkan booth" on
// the cashier computer ends the session here: the screen goes back to Home.
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

const REPORT_EVERY_MS = 30_000;
const SENT_HOME_EVERY_MS = 4_000;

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
  const navigate = useNavigate();
  const known = useRef<number | null>(null);
  const inSession = pathname !== "/";
  useEffect(() => {
    let alive = true;
    const look = async () => {
      try {
        const { sentHomeAt } = await (await fetch("http://localhost:5000/api/kiosk/screen")).json();
        if (!alive || typeof sentHomeAt !== "number") return;
        // A restarted server says 0 again: only a later moment counts.
        const called = known.current !== null && sentHomeAt > known.current;
        known.current = sentHomeAt;
        if (called && inSession) navigate("/", { replace: true });
      } catch { /* server restarting: the next look catches up */ }
    };
    void look();
    const timer = inSession ? setInterval(look, SENT_HOME_EVERY_MS) : undefined;
    return () => { alive = false; clearInterval(timer); };
  }, [inSession, navigate]);
  return null;
}
