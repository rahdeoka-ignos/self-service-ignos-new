// Admin → Status Booth: whether this computer shares its settings with the rest of the studio
// (Pengaturan cloud, backend/configSync.js). Read-only; the connection is "Laporan ke Owner".
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiFetch as fetch } from "../../utils/api";

type TemplateSync = { supported: boolean; version: number | null; lastSyncAt: string | null; lastError: string | null; waiting: "booth" | null };
type Status = { connected: boolean; lastSyncAt: string | null; lastError: string | null; versions: Record<string, number>; templates?: TemplateSync };

const LABELS: Record<string, string> = {
  pricing: "Harga & Paket",
  branding: "Identitas Studio",
  kiosk_theme: "Tema & Alur Kiosk",
  branches: "Cabang",
  softcopy_flow: "Alur Softcopy",
  templates: "Template",
};

const ago = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return min < 1 ? "baru saja" : min < 60 ? `${min} menit lalu` : new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
};

function useSyncStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const load = () => fetch("http://localhost:5000/api/config-sync/status").then((r) => r.json()).then(setStatus).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, []);
  return { status, load };
}

/** Admin → Template Foto: are these templates shared with the studio's other booths (backend/templateSync.js)? */
export function TemplateSyncLine() {
  const { status } = useSyncStatus();
  if (!status) return null;
  const t = status.templates;
  const shared = status.connected && t?.supported;
  const [tone, text] = !shared
    ? ["bg-[var(--admin-muted,#92989d)]", "Hanya di komputer ini"]
    : t.lastError
      ? ["bg-[#f0c36a]", `Belum tersinkron: ${t.lastError}`]
      : t.waiting
        ? ["bg-[#f0c36a]", "Template baru dipasang setelah customer selesai"]
        : ["bg-[#9fd8b4]", t.version ? `Sama di semua booth${t.lastSyncAt ? ` · dicek ${ago(t.lastSyncAt)}` : ""}` : "Perubahan ikut ke semua booth studio"];
  return (
    <p className="mt-2 flex items-center gap-2 text-[12px] text-[var(--admin-secondary,#c3c7ca)]">
      <span className={`w-2 h-2 shrink-0 rounded-full ${tone}`} />
      {text}
    </p>
  );
}

export function ConfigSyncStatus() {
  const { status, load } = useSyncStatus();
  if (!status) return null;

  const versions = { ...status.versions, ...(status.templates?.version ? { templates: status.templates.version } : {}) };
  const ok = status.connected && status.lastSyncAt && !status.lastError;
  return (
    <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">Pengaturan cloud</h2>
          <p className="text-[12px] text-[var(--admin-muted,#92989d)] leading-5 mt-1 max-w-2xl">
            Harga, identitas studio, tema, cabang, Alur Softcopy, dan template foto sama di semua kiosk studio. Perubahan dari admin kiosk mana saja
            atau dari panel owner sampai ke komputer ini dalam 1 menit; layar kiosk memuat ulang saat kembali ke Beranda.
          </p>
        </div>
        <button type="button" onClick={load} aria-label="Muat ulang status" className="text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]">
          <RefreshCw size={15} />
        </button>
      </div>
      <div className="flex items-center gap-2 text-[13px]">
        <span className={`w-2 h-2 rounded-full ${ok ? "bg-[#9fd8b4]" : status.connected ? "bg-[#f0c36a]" : "bg-[var(--admin-muted,#92989d)]"}`} />
        <span className="text-[var(--admin-secondary,#c3c7ca)]">
          {!status.connected
            ? "Belum tersambung. Sambungkan Laporan ke Owner di komputer pusat print (atau komputer ini kalau berdiri sendiri)."
            : status.lastError
              ? `Gagal sinkron: ${status.lastError}`
              : status.lastSyncAt
                ? `Sinkron terakhir ${ago(status.lastSyncAt)}`
                : "Menunggu sinkron pertama…"}
        </span>
      </div>
      {Object.keys(versions).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(versions).map(([key, version]) => (
            <span key={key} className="px-2.5 py-1 rounded-full text-[11px] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-muted,#92989d)]">
              {LABELS[key] || key} · v{version}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
