import { useState } from "react";
import { apiFetch as fetch } from "../../utils/api";

const API = "http://localhost:5000";

export interface SendTarget {
  id: string;
  name: string;
  branch?: string | null;
  online: boolean;
  reachable: boolean;
  /** What the booth is doing (backend/boothDesk.js); null for an app version that does not say. */
  state?: "ready" | "receiving" | "waiting" | "used" | null;
  /** Whose photos are there. */
  customer?: string;
  busy: boolean;
  screen: string | null;
  appVersion?: string | null;
  /** False for a booth on an app version older than 1.0.14 (cannot take photos from here). */
  canReceive?: boolean;
}

/** May photos go to this booth now? More photos for the customer who waits there are fine. */
export function boothOpen(t: SendTarget, customerName: string, clearExisting: boolean): boolean {
  if (!t.online || !t.reachable || t.canReceive === false) return false;
  if (!t.state || t.state === "ready") return true;
  return t.state === "waiting" && !clearExisting && sameName(t.customer, customerName);
}
const sameName = (a = "", b = "") => a.trim() !== "" && a.trim().toLowerCase() === b.trim().toLowerCase();

function status(t: SendTarget): { text: string; tone: string } {
  if (!t.online) return { text: "Offline", tone: "bg-[#a3a3a3]" };
  if (t.canReceive === false) return { text: "Perlu update", tone: "bg-[#b91c1c]" };
  if (!t.reachable) return { text: "Alamat belum diketahui", tone: "bg-[#a3a3a3]" };
  if (t.state === "receiving") return { text: "Menerima foto", tone: "bg-[#d97706]" };
  if (t.state === "waiting") return { text: `Menunggu ${t.customer || "customer"}`, tone: "bg-[#d97706]" };
  if (t.state === "used" || t.busy) return { text: ["Dipakai", t.customer].filter(Boolean).join(" ") + ` · ${t.screen || "sesi"}`, tone: "bg-[#d97706]" };
  return { text: "Siap", tone: "bg-[#16a34a]" };
}

interface Props {
  targets: SendTarget[];
  /** The hostname of the picked booth, "" for this computer. */
  value: string;
  disabled: boolean;
  customerName: string;
  clearExisting: boolean;
  onPick: (id: string) => void;
  /** After a booth was emptied: read the list again. */
  onCleared: () => Promise<void>;
}

/** "Masukkan foto ke": only an empty booth can be picked, and staff empties one here when its customer left. */
export function BoothPicker({ targets, value, disabled, customerName, clearExisting, onPick, onCleared }: Props) {
  const [clearing, setClearing] = useState<SendTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = targets.find((t) => t.id === value);
  const addable = targets.find((t) => t.state === "waiting" && clearExisting && sameName(t.customer, customerName));

  const clear = async (t: SendTarget) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API}/api/photo-send/${encodeURIComponent(t.id)}/clear`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Booth belum bisa dikosongkan. Coba lagi.");
      await onCleared();
      setClearing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booth belum bisa dikosongkan. Coba lagi.");
    } finally { setBusy(false); }
  };

  return (
    <div className="p-3 bg-[#fafafa] rounded-[9px] border border-[#e8e8e8] space-y-2.5">
      <div className="text-[13px] font-medium text-[#171717]" id="booth-picker">Masukkan foto ke</div>
      <div role="group" aria-labelledby="booth-picker" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[null, ...targets].map((t) => {
          const id = t?.id ?? "";
          const active = id === value;
          const open = !t || boothOpen(t, customerName, clearExisting);
          const s = t ? status(t) : null;
          return (
            <div key={id || "self"} className={`flex items-stretch overflow-hidden rounded-[8px] border ${active && open ? "border-[#171717] bg-[#171717] text-white" : open ? "border-[#e5e5e5] bg-white text-[#171717] hover:border-[#a3a3a3]" : "border-[#e8e8e8] bg-[#f5f5f5] text-[#737373]"}`}>
              <button type="button" aria-pressed={active && open} disabled={disabled || !open} onClick={() => onPick(id)}
                title={t?.canReceive === false ? `Aplikasi di booth ini masih versi lama${t.appVersion ? ` (${t.appVersion})` : ""}.` : undefined}
                className="min-w-0 flex-1 cursor-pointer px-3 py-2 text-left disabled:cursor-not-allowed">
                <span className="block truncate text-[12.5px] font-medium">{t?.name ?? "Komputer ini"}</span>
                {s && <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px]"><span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.tone}`} /><span className="truncate" title={s.text}>{s.text}</span></span>}
              </button>
              {t?.online && (t.state === "waiting" || t.state === "used") && (
                <button type="button" disabled={disabled || busy} onClick={() => { setError(null); setClearing(t); }} aria-label={`Kosongkan ${t.name}`}
                  className="shrink-0 cursor-pointer px-3 text-[11.5px] font-medium text-[#404040] underline underline-offset-2 hover:text-[#171717] disabled:cursor-not-allowed disabled:opacity-50">Kosongkan</button>
              )}
            </div>
          );
        })}
      </div>
      {addable && !clearing && <p className="text-[11.5px] text-[#525252]">Foto tambahan untuk {addable.customer}? Matikan "Kosongkan Foto Kamera Sesi Sebelumnya" di bawah, lalu pilih {addable.name}.</p>}
      {picked && !boothOpen(picked, customerName, clearExisting) && !clearing && <p role="alert" className="text-[11.5px] text-[#92400e]">{picked.name} tidak kosong lagi. Pilih yang lain.</p>}
      {clearing && (
        <div role="alertdialog" aria-labelledby="clear-booth" className="space-y-2.5 rounded-[8px] border border-[#e5e5e5] bg-white p-3 text-[12px] text-[#525252]">
          <p id="clear-booth" className="text-[13px] font-medium text-[#171717]">Kosongkan {clearing.name}?</p>
          <p>{clearing.state === "used"
            ? `${clearing.customer || "Customer"} masih di layar ${clearing.screen || "sesi"}. Sesinya dihentikan dan layarnya kembali ke awal.`
            : `Foto ${clearing.customer || "customer"} dikeluarkan dari booth ini.`} Fotonya tetap disimpan sebagai cadangan.</p>
          {error && <p role="alert" className="text-[#b91c1c]">{error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => setClearing(null)} className="cursor-pointer rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12px] text-[#404040] disabled:opacity-50">Batal</button>
            <button type="button" disabled={busy} onClick={() => void clear(clearing)} className="cursor-pointer rounded-[6px] bg-[#b91c1c] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{busy ? "Mengosongkan…" : "Kosongkan"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
