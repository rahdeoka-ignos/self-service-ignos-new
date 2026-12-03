// Admin → Lisensi: which version this kiosk runs and whether an update is waiting. The desktop app
// updates itself (electron/main.cjs); this card only shows its state and lets the owner check now
// or switch to a downloaded update right away (backend/appUpdate.js).
import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { AdminConfirmModal } from "./AdminConfirmModal";

type Result = { status: "none" | "current" | "installed" | "skipped"; version?: string; reason?: string };
type Status = {
  desktop: boolean;
  appVersion: string | null;
  shellReady: boolean;
  updatesOn: boolean;
  running?: string;
  bundled?: boolean;
  pending?: string | null;
  checking?: boolean;
  applying?: boolean;
  lastCheckAt?: string | null;
  lastResult?: Result | null;
  lastError?: string | null;
  nightHours?: number[];
  everyHours?: number;
};

const API = "http://localhost:5000/api/app-update";

const ago = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "baru saja";
  if (min < 60) return `${min} menit lalu`;
  return new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
};

function resultText(s: Status): string {
  if (s.lastError) return `Gagal menghubungi server update: ${s.lastError}`;
  const r = s.lastResult;
  if (!r) return "Belum pernah dicek sejak aplikasi dibuka.";
  if (r.status === "none") return "Belum ada update di server.";
  if (r.status === "current") return "Sudah versi terbaru.";
  if (r.status === "installed") return `Update ${r.version} sudah diunduh.`;
  return `Update ${r.version ?? ""} dilewati: ${r.reason ?? "tidak lolos pemeriksaan"}.`;
}

const pad = (h: number) => `${String(h).padStart(2, "0")}.00`;

export function AppUpdateCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);

  const load = () => fetch(API).then((r) => r.json()).then(setStatus).catch(() => {});
  const busy = Boolean(status?.checking || status?.applying || asking);

  useEffect(() => {
    load();
    const t = setInterval(load, busy ? 3000 : 30000);
    return () => clearInterval(t);
  }, [busy]);

  const send = async (action: "check" | "apply") => {
    setAsking(true);
    try {
      const res = await fetch(`${API}/${action}`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      if (action === "apply") notify.info("Memasang pembaruan", "Layar kiosk menyala lagi dalam sekitar satu menit.");
      // The desktop app picks the request up within a few seconds; keep polling until it reports back.
      setTimeout(() => setAsking(false), 8000);
    } catch (err) {
      setAsking(false);
      notify.error("Tidak bisa diproses", err instanceof Error ? err.message : String(err));
    }
  };

  if (!status) return null;
  const version = status.running || status.appVersion || "?";
  const [from, to] = status.nightHours ?? [2, 5];

  return (
    <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-xl p-6 md:p-8 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-[var(--admin-text,#f4f4f5)] tracking-tight">Versi Aplikasi</h2>
          <p className="text-sm text-[var(--admin-muted,#92989d)] mt-1">
            Versi <span className="font-mono text-[var(--admin-text,#f4f4f5)]">{version}</span>
            {status.bundled ? " (bawaan installer)" : ""}
          </p>
        </div>
        <button type="button" onClick={load} aria-label="Muat ulang status update" className="text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]">
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
        </button>
      </div>

      {!status.desktop ? (
        <p className="text-xs text-[var(--admin-secondary,#c3c7ca)] leading-relaxed">
          Kiosk ini berjalan lewat browser (run.bat / node server.js). Update otomatis hanya ada di aplikasi Pocip Kiosk.
        </p>
      ) : !status.shellReady ? (
        <p className="text-xs text-[var(--admin-secondary,#c3c7ca)] leading-relaxed">
          Aplikasi ini tetap memperbarui diri otomatis, tetapi statusnya baru bisa tampil di sini setelah dipasang ulang dengan installer terbaru.
        </p>
      ) : !status.updatesOn ? (
        <p className="text-xs text-[var(--admin-secondary,#c3c7ca)] leading-relaxed">
          Update otomatis mati karena aplikasi tidak dipasang lewat installer.
        </p>
      ) : (
        <>
          {status.pending ? (
            <div className="rounded-lg border border-[#9fd8b4]/40 bg-[#9fd8b4]/10 p-3 text-xs text-[var(--admin-secondary,#c3c7ca)] leading-relaxed">
              <strong className="text-[var(--admin-text,#f4f4f5)]">Update {status.pending} siap dipasang.</strong> Dipasang otomatis
              pukul {pad(from)}–{pad(to)} atau saat aplikasi dibuka lagi.
            </div>
          ) : null}
          <div className="text-xs text-[var(--admin-muted,#92989d)] space-y-1">
            <p>
              {status.applying
                ? "Sedang memasang pembaruan…"
                : status.checking
                  ? "Sedang mengecek server update…"
                  : resultText(status)}
            </p>
            <p>
              {status.lastCheckAt ? `Terakhir dicek ${ago(status.lastCheckAt)}. ` : ""}
              Dicek otomatis setiap {status.everyHours ?? 6} jam.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => send("check")}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 border border-[var(--admin-border,#2a2d2f)] hover:bg-[var(--admin-raised,#292b2f)] text-[var(--admin-text,#f4f4f5)] rounded-lg text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={15} className={status.checking ? "animate-spin" : ""} />
              <span>Cek sekarang</span>
            </button>
            {status.pending ? (
              <button
                type="button"
                onClick={() => setConfirmApply(true)}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-lg text-sm font-semibold transition-colors cursor-pointer disabled:opacity-40"
              >
                <Download size={15} />
                <span>Pasang sekarang</span>
              </button>
            ) : null}
          </div>
        </>
      )}

      <AdminConfirmModal
        isOpen={confirmApply}
        onClose={() => setConfirmApply(false)}
        onConfirm={() => {
          setConfirmApply(false);
          return send("apply");
        }}
        title={`Pasang update ${status.pending ?? ""} sekarang?`}
        category="Versi Aplikasi"
        description="Layar kiosk menampilkan “Memasang pembaruan” sekitar satu menit, lalu kembali ke layar awal. Pastikan tidak ada pelanggan yang sedang sesi foto."
        confirmText="Pasang sekarang"
        variant="warning"
      />
    </div>
  );
}
