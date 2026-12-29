import { useRef, useState } from "react";
import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";

const API = "http://localhost:5000";

export interface AddonMediaFile {
  kind: "video" | "image";
  builtIn: boolean;
  custom: { size: number; updatedAt: string } | null;
}

export interface AddonMediaList {
  editable: boolean;
  maxBytes: number;
  files: Record<string, AddonMediaFile>;
  /** Chosen in the owner panel, for every kiosk: goes before the file of this computer. */
  panel?: Record<string, { kind: "video" | "image"; size: number; url: string | null }>;
}

/** "/addons/cetak4r.mp4" → "cetak4r.mp4"; null when the add-on shows something else. Same rule as backend/addonMedia.js. */
export function addonMediaSlot(image?: string): string | null {
  const m = /^\/addons\/([^/?#]+)$/.exec((image || "").trim());
  if (!m || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/.test(m[1]) || m[1].includes("..")) return null;
  return /\.(mp4|webm|png|jpe?g|webp)$/i.test(m[1]) ? m[1] : null;
}

export async function fetchAddonMedia(): Promise<AddonMediaList | null> {
  try {
    const res = await fetch(`${API}/api/addon-media`);
    const body = await res.json();
    return res.ok && body.success ? body : null;
  } catch {
    return null;
  }
}

const isVideo = (name: string) => /\.(mp4|webm)$/i.test(name);
const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
const wita = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " WITA";

function acceptFor(name: string) {
  if (/\.mp4$/i.test(name)) return "video/mp4,.mp4";
  if (/\.webm$/i.test(name)) return "video/webm,.webm";
  return "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
}

/**
 * The preview an add-on shows the customer, with "Ganti video" / "Pakai bawaan". The file is saved
 * on this computer straight away (not with the prices), under the name the add-on already uses.
 */
export function AddonMediaControl({
  slot,
  title,
  media,
  onChange,
}: {
  slot: string;
  title: string;
  media: AddonMediaList | null;
  onChange: (slot: string, file: AddonMediaFile) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"" | "upload" | "reset">("");
  const [previewFailed, setPreviewFailed] = useState(false);
  const file = media?.files[slot];
  const video = isVideo(slot);
  const noun = video ? "video" : "gambar";
  const available = Boolean(file?.custom || file?.builtIn);
  const version = file?.custom?.updatedAt || "bawaan";
  const previewSrc = `${API}/addons/${encodeURIComponent(slot)}?v=${encodeURIComponent(version)}`;

  const upload = async (picked: File) => {
    if (media && picked.size > media.maxBytes) {
      notify.error("File Terlalu Besar", `Maksimal ${megabytes(media.maxBytes)}. Perkecil ${noun} lalu coba lagi.`);
      return;
    }
    setBusy("upload");
    try {
      const res = await fetch(`${API}/api/addon-media/${encodeURIComponent(slot)}`, {
        method: "PUT",
        headers: { "Content-Type": picked.type || "application/octet-stream" },
        body: picked,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || `Server menolak file (${res.status}).`);
      setPreviewFailed(false);
      onChange(slot, body.file);
      notify.success(`${video ? "Video" : "Gambar"} ${title} Diganti`, "Langsung dipakai di layar pelanggan komputer ini.");
    } catch (err) {
      notify.error(`Gagal Mengganti ${video ? "Video" : "Gambar"}`, err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const reset = async () => {
    setBusy("reset");
    try {
      const res = await fetch(`${API}/api/addon-media/${encodeURIComponent(slot)}`, { method: "DELETE" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || `Server menolak (${res.status}).`);
      setPreviewFailed(false);
      onChange(slot, body.file);
      notify.success(body.file?.builtIn ? `Kembali ke ${noun} bawaan` : `${video ? "Video" : "Gambar"} sendiri dihapus`);
    } catch (err) {
      notify.error("Gagal", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const own = media?.panel?.[slot];
  if (own) {
    return (
      <div className="mt-2.5 flex items-center gap-3">
        <div className="w-16 h-10 rounded-md overflow-hidden bg-[var(--admin-tab,#343638)] shrink-0">
          {own.url && (own.kind === "video"
            ? <video src={`${API}${own.url}`} muted loop autoPlay playsInline preload="metadata" className="w-full h-full object-cover" />
            : <img src={`${API}${own.url}`} alt="" className="w-full h-full object-cover" />)}
        </div>
        <div className="min-w-0 flex-1 text-[11px] leading-[1.5] text-[#c0d0e7]">
          {own.url ? `Dari panel owner · ${own.size < 100_000 ? `${Math.ceil(own.size / 1024)} KB` : megabytes(own.size)}` : "Dari panel owner, sedang diunduh"}
          <div className="text-[var(--admin-muted,#92989d)]">Ganti di panel: Harga &amp; Paket → Gambar add-on</div>
        </div>
      </div>
    );
  }

  let status: string;
  if (!media) status = `Status ${noun} tidak terbaca.`;
  else if (file?.custom) status = `${video ? "Video" : "Gambar"} sendiri · ${megabytes(file.custom.size)} · ${wita(file.custom.updatedAt)}`;
  else if (file?.builtIn) status = `${video ? "Video" : "Gambar"} bawaan aplikasi`;
  else status = `Belum ada ${noun}: layar pelanggan menampilkan kotak kosong.`;

  const canEdit = Boolean(media?.editable);
  const buttonClass =
    "h-7 px-2.5 rounded-md text-[11px] font-medium border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:text-[var(--admin-text,#f4f4f5)] hover:border-[var(--admin-muted,#92989d)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors";

  return (
    <div className="mt-2.5 flex items-center gap-3">
      <div className="w-16 h-10 rounded-md overflow-hidden bg-[var(--admin-tab,#343638)] shrink-0 flex items-center justify-center">
        {available && !previewFailed ? (
          video ? (
            <video key={previewSrc} src={previewSrc} muted loop autoPlay playsInline preload="metadata" className="w-full h-full object-cover" onError={() => setPreviewFailed(true)} />
          ) : (
            <img key={previewSrc} src={previewSrc} alt="" className="w-full h-full object-cover" onError={() => setPreviewFailed(true)} />
          )
        ) : (
          <span className="text-[10px] text-[var(--admin-muted,#92989d)]">{available ? "—" : "kosong"}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className={`text-[11px] leading-[1.5] ${file?.custom ? "text-[#c0d0e7]" : available ? "text-[var(--admin-muted,#92989d)]" : "text-[#e7b4a8]"}`}>{status}</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <button
            type="button"
            className={buttonClass}
            disabled={!canEdit || Boolean(busy)}
            title={canEdit ? `File ${video ? "MP4" : "PNG/JPG"} disimpan di komputer ini sebagai ${slot}` : "Hanya bisa di aplikasi Pocip (folder data terpisah)."}
            onClick={() => input.current?.click()}
          >
            {busy === "upload" ? "Mengunggah…" : `Ganti ${noun}`}
          </button>
          {file?.custom && (
            <button type="button" className={buttonClass} disabled={!canEdit || Boolean(busy)} onClick={reset}>
              {busy === "reset" ? "Menghapus…" : file.builtIn ? "Pakai bawaan" : `Hapus ${noun}`}
            </button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={acceptFor(slot)}
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (picked) upload(picked);
          }}
        />
      </div>
    </div>
  );
}
