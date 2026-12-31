import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { billRequest, type BillRef } from "../../utils/sessionBill";
import { staffPrimary as primary, staffSecondary as secondary } from "./StaffPinForm";
import type { BillAnswer } from "../../types/booking";

interface Photo { name: string; image: string }
type PhotoPage = BillAnswer & { photos: Photo[]; total: number; next: number | null };

/** Staff picks the keepsake photo of a visit (backend/keepsake.js). `ticket`: from the staff PIN, on the customer screen. */
export function KeepsakeDialog({ session, name, ticket, onClose, onSaved }: { session: BillRef; name: string; ticket?: string; onClose: () => void; onSaved: (answer: BillAnswer) => void }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<"load" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const load = useCallback(async (offset: number) => {
    setBusy("load");
    setError(null);
    try {
      const page = await billRequest<PhotoPage>(session, "photos", { ticket, offset });
      setPhotos((before) => [...before.filter((p) => !page.photos.some((x) => x.name === p.name)), ...page.photos]);
      setNext(page.next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fotonya belum bisa dibuka. Coba lagi.");
    } finally { setBusy(null); }
  }, [session, ticket]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    dialog.current?.focus();
    void load(0);
  }, [load]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && busy !== "save") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      onSaved(await billRequest<BillAnswer>(session, "keepsake", { ticket, photo: picked }));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fotonya belum tersimpan. Coba lagi.");
      setBusy(null);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 p-4 font-['Inter',sans-serif]">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="keepsake-title" className="flex max-h-[92dvh] w-full max-w-[640px] flex-col rounded-[16px] bg-white text-left text-[#171717] shadow-xl outline-none">
        <div className="flex items-start justify-between gap-4 p-6 pb-4">
          <div className="min-w-0">
            <h2 id="keepsake-title" className="text-[20px] font-semibold leading-tight">Foto kenangan</h2>
            {name && <p className="mt-1 text-[15px] text-[#525252] [overflow-wrap:anywhere]">{name}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={busy === "save"} aria-label="Tutup" className="-m-2 flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-[#f5f5f5] cursor-pointer disabled:opacity-40"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6">
          {photos.length > 0 && (
            <div className="grid grid-cols-3 gap-2 p-1 sm:grid-cols-4">
              {photos.map((p, n) => (
                <button key={p.name} type="button" disabled={busy === "save"} aria-pressed={picked === p.name} aria-label={`Foto ${n + 1}`} onClick={() => setPicked(p.name)}
                  className={`aspect-square cursor-pointer overflow-hidden rounded-[10px] bg-[#f5f5f5] outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#171717] ${picked === p.name ? "ring-4 ring-[#171717]" : ""}`}>
                  <img src={p.image} alt="" className="size-full object-contain" />
                </button>
              ))}
            </div>
          )}
          {busy === "load" && <p className="flex items-center gap-2 py-6 text-[15px] text-[#525252]"><Loader2 size={18} className="animate-spin" />Membuka foto…</p>}
          {!busy && !error && !photos.length && <p className="py-6 text-[15px] text-[#525252]">Foto sesi ini sudah tidak ada di komputer booth.</p>}
          {!busy && next !== null && photos.length > 0 && <button type="button" onClick={() => void load(next)} className={`${secondary} mt-3 w-full`}>Foto lain</button>}
        </div>
        <div className="p-6 pt-4">
          {error && <p role="alert" className="mb-3 text-[14px] text-[#b91c1c]">{error}</p>}
          {error && !photos.length ? <button type="button" onClick={() => void load(0)} className={`${secondary} w-full`}>Coba lagi</button>
            : <button type="button" onClick={() => void save()} disabled={!picked || busy !== null} className={`${primary} w-full`}>{busy === "save" ? "Menyimpan…" : "Pakai foto ini"}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
