// Pengaturan cloud: prices, branding and theme are read once when the kiosk screen loads. When
// the server pulls newer settings (changed on another kiosk or in the owner panel), the customer
// screen reloads itself, but only on Home, so no customer is interrupted mid-session.
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { apiFetch as fetch } from "../../utils/api";

const CHECK_EVERY_MS = 30_000;

export function SettingsReloader() {
  const location = useLocation();
  const first = useRef<number | null>(null);
  const pending = useRef(false);
  const onHome = location.pathname === "/";

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const { stamp } = await (await fetch("http://localhost:5000/api/config-sync/stamp")).json();
        if (!alive || typeof stamp !== "number") return;
        if (first.current === null) first.current = stamp;
        else if (stamp !== first.current) pending.current = true;
        if (pending.current && window.location.pathname === "/") window.location.reload();
      } catch { /* server restarting: try again later */ }
    };
    void check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  // Back on Home after a session: apply settings that arrived meanwhile.
  useEffect(() => {
    if (onHome && pending.current) window.location.reload();
  }, [onHome]);

  return null;
}
