import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { AdminLayout } from "../components/AdminLayout";
import { usePageTitle } from "../../hooks/usePageTitle";
import { OwnerNotifySettings } from "../components/OwnerNotifySettings";
import { ConfigSyncStatus } from "../components/ConfigSyncStatus";
import { useSecurity } from "../../context/SecurityContext";

const API = "http://localhost:5000";
const REFRESH_MS = 10_000;
const LOW_DISK_BYTES = 10 * 1024 ** 3;

type Booth = {
  hostname: string;
  name: string;
  role: "hub" | "kiosk" | "off";
  branch: string | null;
  platform: string | null;
  /** Reported from 1.0.15; a 1.0.14 booth reports `port` but no version. */
  appVersion?: string | null;
  port?: number | null;
  online: boolean;
  lastSeenAgoSec: number;
  camera: { supported: boolean; connected?: boolean; deviceName?: string | null; cardReaders?: number };
  disk: { freeBytes?: number | null; usedPercent?: number | null };
  uploadQueue: number;
  uploading: boolean;
  sessionsToday: number;
  revenueToday: number;
  lastSessionAt: string | null;
  drivePending: number;
  driveFailed: number;
  lastPrint: { at: string | null; status: string | null; productType: string | null } | null;
  failedPrintsToday: number;
  printerAlert: string | null;
  supplyWarnings: number;
};
type Payload = { role: "hub" | "kiosk" | "off"; thisHostname: string; booths: Booth[]; hubError?: string; updatedAt: string };

const ROLE_LABEL = { hub: "Pusat Print", kiosk: "Kiosk", off: "Mandiri" } as const;
const PLATFORM_LABEL: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };
/** "Pocip 1.0.15"; booths before 1.0.15 do not report their version. */
const versionLabel = (b: Booth) => (b.appVersion ? `Pocip ${b.appVersion}` : b.port ? "Pocip 1.0.14" : b.role === "kiosk" ? "Versi lama (perlu update)" : null);
const PRINT_STATUS: Record<string, string> = { submitted: "terkirim", failed: "gagal", skipped: "tidak dicetak" };

const rupiah = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
function ago(sec: number) {
  if (sec < 60) return `${sec} dtk lalu`;
  if (sec < 3600) return `${Math.round(sec / 60)} mnt lalu`;
  return `${Math.round(sec / 3600)} jam lalu`;
}

const card = "bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl";
const DOT = { ok: "bg-[#9fd8b4]", warn: "bg-[#f0c36a]", bad: "bg-[#f18e9a]", idle: "bg-[#92989d]" };

function Row({ label, tone, children }: { label: string; tone: keyof typeof DOT; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 text-[12px]">
      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${DOT[tone]}`} />
      <span className="w-[96px] shrink-0 text-[var(--admin-muted,#92989d)]">{label}</span>
      <span className="min-w-0 text-[var(--admin-text,#f4f4f5)]">{children}</span>
    </div>
  );
}

function BoothCard({ booth, isThis }: { booth: Booth; isThis: boolean }) {
  const free = booth.disk.freeBytes ?? null;
  const diskTone = free === null ? "idle" : free < LOW_DISK_BYTES || (booth.disk.usedPercent ?? 0) >= 90 ? "warn" : "ok";
  const cam = booth.camera;
  return (
    <div className={`${card} p-5 space-y-4 ${booth.online ? "" : "opacity-60"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)] truncate">{booth.name}</h3>
            <span className="text-[10px] px-2 py-0.5 rounded-full border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)]">{ROLE_LABEL[booth.role]}</span>
            {isThis && <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#c0d0e7] text-[#111b23] font-medium">Komputer ini</span>}
          </div>
          <p className="text-[11px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
            {[booth.branch, booth.platform ? PLATFORM_LABEL[booth.platform] || booth.platform : null, versionLabel(booth), booth.hostname].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="shrink-0 inline-flex items-center gap-1.5 text-[12px] text-[var(--admin-secondary,#c3c7ca)]">
          <span className={`w-2 h-2 rounded-full ${booth.online ? DOT.ok : DOT.bad}`} />
          {booth.online ? "Online" : `Offline · ${ago(booth.lastSeenAgoSec)}`}
        </span>
      </div>

      <div className="space-y-2">
        <Row label="Kamera" tone={!cam.supported ? "idle" : cam.connected ? "ok" : "warn"}>
          {!cam.supported ? "Tidak dipantau di macOS" : cam.connected ? `Terhubung${cam.deviceName ? ` · ${cam.deviceName}` : ""}` : "Tidak terhubung"}
          {cam.supported && cam.cardReaders ? ` · ${cam.cardReaders} card reader` : ""}
        </Row>
        <Row label="Disk" tone={diskTone}>
          {free === null ? "Tidak diketahui" : `${gb(free)} kosong${booth.disk.usedPercent !== null && booth.disk.usedPercent !== undefined ? ` · terpakai ${booth.disk.usedPercent}%` : ""}`}
        </Row>
        <Row label="Upload Drive" tone={booth.driveFailed > 0 ? "warn" : booth.uploading || booth.uploadQueue > 0 ? "idle" : "ok"}>
          {booth.uploading ? "Sedang mengunggah" : booth.uploadQueue > 0 ? `${booth.uploadQueue} sesi di antrean` : "Semua terunggah"}
          {booth.driveFailed > 0 ? ` · ${booth.driveFailed} gagal` : ""}
        </Row>
        <Row label="Sesi hari ini" tone={booth.sessionsToday > 0 ? "ok" : "idle"}>
          {booth.sessionsToday} sesi · {rupiah(booth.revenueToday)}
          {booth.lastSessionAt ? ` · terakhir ${clock(booth.lastSessionAt)}` : ""}
        </Row>
        <Row label="Print" tone={booth.failedPrintsToday > 0 ? "warn" : booth.lastPrint ? "ok" : "idle"}>
          {booth.lastPrint?.at
            ? `Terakhir ${clock(booth.lastPrint.at)} · ${PRINT_STATUS[booth.lastPrint.status || ""] || booth.lastPrint.status}`
            : "Belum ada cetakan"}
          {booth.failedPrintsToday > 0 ? ` · ${booth.failedPrintsToday} gagal hari ini` : ""}
        </Row>
        {booth.role !== "kiosk" && (
          <Row label="Printer" tone={booth.printerAlert ? "bad" : booth.supplyWarnings > 0 ? "warn" : "ok"}>
            {booth.printerAlert || (booth.supplyWarnings > 0 ? `${booth.supplyWarnings} peringatan kertas/tinta` : "Normal")}
          </Row>
        )}
      </div>
    </div>
  );
}

export function AdminBoothStatusPage() {
  const isStaff = useSecurity().role === "staff";
  usePageTitle("Status Booth");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (manual = false) => {
    if (manual) setLoading(true);
    try {
      const res = await fetch(`${API}/api/booths`);
      if (!res.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Server masih versi lama. Restart server lalu muat ulang halaman ini.");
      }
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error || "Gagal memuat status booth.");
      setData(body);
    } catch (err) {
      notify.error("Gagal Memuat Status Booth", err, { id: "booth-status" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(() => load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const booths = data?.booths ?? [];
  const online = booths.filter((b) => b.online).length;
  const sessions = booths.reduce((n, b) => n + b.sessionsToday, 0);
  const revenue = booths.reduce((n, b) => n + b.revenueToday, 0);
  const failedPrints = booths.reduce((n, b) => n + b.failedPrintsToday, 0);

  return (
    <AdminLayout>
      <div className="w-full px-5 pb-8 pt-3 lg:px-[34px] space-y-7 text-[13px]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[var(--admin-border,#2a2d2f)]">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">Operasional Studio</p>
            <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] leading-[1.25] mt-1.5">Status Booth</h1>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.8] mt-1 max-w-2xl">
              Semua booth yang tersambung ke pusat print, diperbarui otomatis. Booth dianggap offline bila tidak melapor lebih dari 1,5 menit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {data ? `Diperbarui ${new Date(data.updatedAt).toLocaleTimeString("id-ID")}` : "Memuat..."}
          </button>
        </div>

        {data?.role === "off" && (
          <div className={`${card} p-4 text-[12px] text-[var(--admin-secondary,#c3c7ca)]`}>
            Komputer ini belum tersambung ke pusat print, jadi hanya statusnya sendiri yang tampil. Sambungkan lewat Admin → Printer &amp; Kertas → Pusat Print.
          </div>
        )}
        {data?.hubError && (
          <div className={`${card} p-4 text-[12px] text-[var(--admin-pending,#d7b8d6)]`}>
            Pusat print tidak bisa dihubungi ({data.hubError}). Hanya status komputer ini yang tampil.
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            ["Booth online", `${online} / ${booths.length}`],
            ["Sesi hari ini", String(sessions)],
            ["Omzet hari ini", rupiah(revenue)],
            ["Print gagal hari ini", String(failedPrints)],
          ].map(([label, value]) => (
            <div key={label} className={`${card} p-5 space-y-1`}>
              <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">{label}</span>
              <div className="text-[22px] font-semibold font-mono tracking-tight text-[var(--admin-text,#f4f4f5)]">{value}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {booths.map((b) => (
            <BoothCard key={b.hostname} booth={b} isThis={b.hostname === data?.thisHostname} />
          ))}
        </div>

        {/* Laporan ke Owner: pairing and settings are the owner's */}
        {!isStaff && <OwnerNotifySettings />}
        {!isStaff && <ConfigSyncStatus />}
      </div>
    </AdminLayout>
  );
}
