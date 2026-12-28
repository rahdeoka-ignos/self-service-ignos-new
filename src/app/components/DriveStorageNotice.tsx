import { ExternalLink, RefreshCw } from "lucide-react";

/** Space in the studio's Google account (backend/driveAccount.js storageState); null = Google did not say. */
export type DriveStorage = { limitBytes: number; freeBytes: number; level: "ok" | "low" | "full" } | null;

export function driveSize(bytes: number) {
  const gb = bytes / 1024 ** 3;
  return gb >= 1
    ? `${gb.toLocaleString("id-ID", { maximumFractionDigits: gb < 10 ? 1 : 0 })} GB`
    : `${Math.floor(bytes / 1024 ** 2)} MB`;
}

const PANEL_PATH = "panel owner → Pengaturan kiosk → Google Drive";

/** Admin → Pesan Softcopy: the Drive is full (uploads stop) or nearly full. */
export function DriveStorageNotice({ level, storage, email, viaPanel, isStaff, switching, onSwitch }: {
  level: "low" | "full";
  storage?: DriveStorage;
  email?: string | null;
  viaPanel?: boolean;
  isStaff: boolean;
  switching: boolean;
  onSwitch: () => void;
}) {
  const full = level === "full";
  const facts = [storage && `Sisa ${driveSize(storage.freeBytes)} dari ${driveSize(storage.limitBytes)}`, email].filter(Boolean).join(" · ");
  const advice = isStaff
    ? "Beri tahu owner untuk mengganti akun Google Drive."
    : viaPanel ? `Ganti akunnya di ${PANEL_PATH}, atau kosongkan Drive.` : "Ganti ke akun lain, atau kosongkan Drive.";
  return (
    <div role="status" className="p-5 border border-[var(--admin-border,#2a2d2f)] rounded-2xl bg-[var(--admin-card,#1c1f20)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 shrink-0 rounded-full ${full ? "bg-[var(--admin-danger,#f18e9a)]" : "bg-[#d7b8d6]"}`} />
          <strong className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">{full ? "Google Drive penuh" : "Google Drive hampir penuh"}</strong>
        </div>
        {facts && <p className="text-[12px] text-[var(--admin-secondary,#c3c7ca)] mt-1 break-words">{facts}</p>}
        <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1 leading-[1.6] max-w-2xl">
          {full && "Foto baru aman di komputer ini, belum masuk Drive. "}{advice}
        </p>
      </div>
      {!isStaff && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a href="https://drive.google.com/drive/quota" target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors">
            <ExternalLink size={13} />
            <span>Kosongkan Drive</span>
          </a>
          {!viaPanel && (
            <button type="button" onClick={onSwitch} disabled={switching}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50">
              <RefreshCw size={13} />
              <span>{switching ? "Membuka browser..." : "Ganti akun"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
