import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useEffect, useState } from "react";
import { BellRing, Plug, PowerOff, RefreshCw, Wand2 } from "lucide-react";

const API = "http://localhost:5000";
const CODE_PREFIX = "POCIP-NOTIFY:";
const REFRESH_MS = 15_000;

type Config = { enabled: boolean; url: string | null; tokenHint: string | null };
type Status = { lastAt: string | null; ok: boolean | null; error: string | null; branch: string | null } | null;
type Payload = {
  role: "hub" | "kiosk" | "off";
  config: Config;
  status: Status;
  defaultBranch?: string | null;
  defaultUrl?: string;
  hasLicense?: boolean;
};

const card = "bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl";
const inputClass =
  "w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[12px] font-mono outline-none bg-[var(--admin-canvas,#111114)] text-[var(--admin-text,#f4f4f5)] transition-colors";
const secondaryButton =
  "inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40";
const primaryButton =
  "inline-flex items-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

/**
 * Admin → Status Booth → "Laporan ke Owner": connects this computer to the online
 * notification server (Telegram/email for the owner). Set up on the print hub, or on a
 * standalone kiosk; plain kiosks are reported by their hub.
 */
export function OwnerNotifySettings() {
  const [data, setData] = useState<Payload | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [serverUrl, setServerUrl] = useState("");

  const load = async () => {
    try {
      const res = await fetch(`${API}/api/owner-notify`);
      if (!res.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Server masih versi lama. Restart server lalu muat ulang halaman ini.");
      }
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error || "Gagal memuat pengaturan laporan.");
      setData(body);
      setBranch((b) => b || body.defaultBranch || "");
      setServerUrl((u) => u || body.defaultUrl || "");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const save = async (body: { code?: string; enabled: boolean }) => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/owner-notify`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.error || "Gagal menyimpan.");
      setData((d) => (d ? { ...d, config: result.config, status: result.status } : d));
      setCode("");
      if (!result.config.enabled) notify.info("Laporan ke Owner Dimatikan", "Owner tidak menerima notifikasi dari cabang ini.");
      else if (result.status?.ok) notify.success("Tersambung", `Laporan diterima server untuk cabang ${result.status.branch}.`);
      else notify.error("Tersimpan, tapi Laporan Gagal", result.status?.error || "Server notifikasi belum menjawab.");
    } catch (err) {
      notify.error("Gagal Menyimpan", err);
    } finally {
      setBusy(false);
    }
  };

  // Uses this computer's license to prove the studio; no code to copy.
  const pair = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/owner-notify/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branch, url: serverUrl }),
      });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.error || "Gagal menyambungkan.");
      setData((d) => (d ? { ...d, config: result.config, status: result.status } : d));
      notify.success(
        "Tersambung Otomatis",
        `${result.studio} · cabang ${result.branch}${result.created ? " (cabang baru dibuat di server)" : ""}.`,
      );
    } catch (err) {
      notify.error("Gagal Menyambungkan", err);
    } finally {
      setBusy(false);
    }
  };

  const codeLooksRight = code.trim().toUpperCase().startsWith(CODE_PREFIX);
  const config = data?.config;
  const status = data?.status;

  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 w-8 h-8 shrink-0 rounded-full bg-[var(--admin-raised,#292b2f)] flex items-center justify-center text-[var(--admin-secondary,#c3c7ca)]">
          <BellRing size={15} />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">Laporan ke Owner</h2>
          <p className="text-[12px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5 max-w-2xl">
            Kirim status cabang ini ke server notifikasi setiap menit, supaya owner dapat Telegram/email saat kertas habis, printer bermasalah,
            booth offline, atau cabang tidak melapor di jam kerja.
          </p>
        </div>
      </div>

      {error && <p className="text-[12px] text-[var(--admin-pending,#d7b8d6)]">{error}</p>}

      {data?.role === "kiosk" ? (
        <p className="text-[12px] text-[var(--admin-secondary,#c3c7ca)]">
          Komputer ini berperan sebagai Kiosk. Statusnya sudah ikut dilaporkan oleh pusat print, jadi tidak perlu diatur di sini.
        </p>
      ) : (
        data && (
          <>
            <div className="text-[12px] space-y-1">
              {config?.url ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[var(--admin-text,#f4f4f5)]">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        !config.enabled ? "bg-[#92989d]" : status?.ok ? "bg-[#9fd8b4]" : status?.ok === false ? "bg-[#f18e9a]" : "bg-[#f0c36a]"
                      }`}
                    />
                    {!config.enabled
                      ? "Dimatikan"
                      : status?.ok
                        ? `Tersambung · cabang ${status.branch}`
                        : status?.ok === false
                          ? "Gagal melapor"
                          : "Menunggu laporan pertama"}
                    {config.enabled && status?.lastAt && (
                      <span className="text-[var(--admin-muted,#92989d)]">· terakhir {clock(status.lastAt)}</span>
                    )}
                  </div>
                  {config.enabled && status?.ok === false && status.error && (
                    <p className="text-[var(--admin-pending,#d7b8d6)]">{status.error}</p>
                  )}
                  <p className="text-[var(--admin-muted,#92989d)] break-all">
                    {config.url} · token {config.tokenHint}
                  </p>
                </>
              ) : (
                <p className="text-[var(--admin-secondary,#c3c7ca)]">
                  Belum tersambung. Buka server notifikasi → Cabang → pilih cabang ini, salin kode sambungnya, lalu tempel di bawah.
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--admin-border,#2a2d2f)] p-4 space-y-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                  {config?.url ? "Sambungkan ulang otomatis" : "Sambungkan otomatis"}
                </h3>
                <p className="text-[11px] text-[var(--admin-muted,#92989d)] leading-[1.6] mt-0.5">
                  Memakai lisensi komputer ini untuk mengenali studio, lalu cabang dibuat atau dipakai di server notifikasi. Tidak perlu menyalin kode.
                </p>
              </div>
              {data.hasLicense === false ? (
                <p className="text-[12px] text-[var(--admin-pending,#d7b8d6)]">Komputer ini belum punya lisensi aktif. Aktifkan lisensi di Admin → Lisensi dulu.</p>
              ) : (
                <>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <label className="block text-[11px] text-[var(--admin-secondary,#c3c7ca)]">
                      Nama cabang
                      <input value={branch} onChange={(e) => setBranch(e.target.value)} maxLength={60} placeholder="Tabanan" className={`${inputClass} mt-1 font-sans`} />
                    </label>
                    <label className="block text-[11px] text-[var(--admin-secondary,#c3c7ca)]">
                      Server notifikasi
                      <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} spellCheck={false} className={`${inputClass} mt-1`} />
                    </label>
                  </div>
                  <button type="button" className={primaryButton} disabled={busy || !branch.trim() || !serverUrl.trim()} onClick={pair}>
                    {busy ? <RefreshCw size={13} className="animate-spin" /> : <Wand2 size={13} />}
                    Sambungkan otomatis
                  </button>
                </>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-[11px] text-[var(--admin-muted,#92989d)]">Atau tempel kode sambung dari halaman Cabang di server notifikasi:</p>
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                rows={2}
                spellCheck={false}
                placeholder={config?.url ? "Tempel kode baru hanya bila token diganti" : "POCIP-NOTIFY:…"}
                className={inputClass}
              />
              {code.trim() && !codeLooksRight && (
                <p className="text-[11px] text-[var(--admin-pending,#d7b8d6)]">Kode sambung harus diawali {CODE_PREFIX}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={primaryButton}
                disabled={busy || (!codeLooksRight && !config?.url)}
                onClick={() => save({ code: codeLooksRight ? code : undefined, enabled: true })}
              >
                {busy ? <RefreshCw size={13} className="animate-spin" /> : <Plug size={13} />}
                {config?.enabled ? "Simpan & Tes" : "Aktifkan & Tes"}
              </button>
              {config?.url && config.enabled && (
                <button type="button" className={secondaryButton} disabled={busy} onClick={() => save({ enabled: false })}>
                  <PowerOff size={13} /> Matikan laporan
                </button>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
