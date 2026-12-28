import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Loader2, X } from "lucide-react";
import { useNavigate } from "react-router";
import { apiFetch } from "../../utils/api";
import { addonsOnlyStartState } from "../../utils/homeShortcuts.js";
import { startExtraSession } from "../../utils/sessionTracker";
import { SERVICE_LABELS } from "../../utils/sessionRates";
import { rupiah } from "../../utils/sessionBill";
import { StaffPinForm, staffField, staffPrimary, staffSecondary } from "./StaffPinForm";

interface FinishedSession {
  id: string;
  time: string;
  name: string;
  addonsOnly: boolean;
  serviceId: string;
  serviceName: string | null;
  peopleCount: number;
  /** Additions it already has. */
  extras: number;
  /** Photos of it still on this computer. */
  photos: number;
  /** Not paid on this kiosk yet; 0 when it is, or when this kiosk takes no payments. */
  due: number;
}

const SEARCH_FROM = 8;

async function ask<T>(path: string, body: object): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`http://localhost:5000/api/session-extras${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Server kiosk tidak menjawab. Coba lagi.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error || `Server kiosk menjawab HTTP ${res.status}.`);
  return data;
}

const describe = (s: FinishedSession) => [
  s.addonsOnly ? "Hanya add-on" : `${s.serviceName || SERVICE_LABELS[s.serviceId] || "Sesi foto"} · ${s.peopleCount} orang`,
  s.photos ? `${s.photos} foto` : "Foto tidak ada",
  s.extras ? `${s.extras} tambahan` : "",
].filter(Boolean).join(" · ");

/** A customer whose session is finished wants something more: staff PIN, the session, then the add-ons (backend/sessionExtras.js). */
export function CustomerExtraDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [list, setList] = useState<{ ticket: string; sessions: FinishedSession[] } | null>(null);
  const [noPhotos, setNoPhotos] = useState<FinishedSession | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<"" | "list" | "start">("");
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const run = async (what: "list" | "start", job: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : "Gagal. Coba lagi."); } finally { setBusy(""); }
  };
  const open = (pin: string) => run("list", async () => setList(await ask("", { pin })));
  const start = (s: FinishedSession) => run("start", async () => {
    const first = await ask<{ id: string; time: string; name: string; startedAt: string }>(`/${s.id}/start`, { ticket: list!.ticket });
    startExtraSession(first);
    navigate("/add-ons", { state: addonsOnlyStartState() });
  });

  useEffect(() => { (dialog.current?.querySelector<HTMLElement>("input") ?? dialog.current)?.focus(); }, [list === null]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  const wanted = search.trim().toLowerCase();
  const shown = (list?.sessions ?? []).filter((s) => !wanted || `${s.name} ${s.time}`.toLowerCase().includes(wanted));

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 font-['Inter',sans-serif]">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="extra-title" className="flex max-h-[92dvh] w-full max-w-[520px] flex-col rounded-[16px] bg-white p-6 text-left text-[#171717] shadow-xl outline-none">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id="extra-title" className="text-[20px] font-semibold leading-tight">{noPhotos ? "Foto tidak ada" : "Tambahan customer"}</h2>
          <button type="button" onClick={onClose} disabled={busy !== ""} aria-label="Tutup" className="-m-2 flex size-11 cursor-pointer items-center justify-center rounded-full hover:bg-[#f5f5f5] disabled:opacity-40"><X size={20} /></button>
        </div>

        {!list && <StaffPinForm busy={busy !== ""} onSubmit={(pin) => void open(pin)} />}

        {busy === "start" && <p role="status" className="flex items-center gap-2 py-6 text-[15px] text-[#525252]"><Loader2 size={18} className="animate-spin" />Menyiapkan foto…</p>}

        {list && noPhotos && busy !== "start" && (
          <>
            <p className="text-[15px] text-[#525252]">Foto {noPhotos.name || `sesi ${noPhotos.time}`} sudah tidak ada di komputer ini.</p>
            <ul className="mt-2 list-disc pl-5 text-[15px] text-[#525252]">
              <li>Tambahan perlu foto: impor lagi fotonya{noPhotos.name ? ` dengan nama ${noPhotos.name}` : ""}, lalu ulangi dari sini.</li>
              <li>Tidak perlu foto: langsung lanjut.</li>
            </ul>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setNoPhotos(null); setError(null); }} className={staffSecondary}>Kembali</button>
              <button type="button" onClick={() => void start(noPhotos)} className={staffPrimary}>Lanjut tanpa foto</button>
            </div>
          </>
        )}

        {list && !noPhotos && busy !== "start" && (
          <>
            {list.sessions.length > SEARCH_FROM && <input aria-label="Cari nama atau jam" placeholder="Cari nama atau jam" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} className={`${staffField} mb-2 shrink-0`} />}
            {shown.length === 0 && <p className="py-6 text-[15px] text-[#525252]">{list.sessions.length ? "Tidak ada yang cocok." : "Belum ada sesi selesai hari ini di komputer ini."}</p>}
            <ul className="min-h-0 divide-y divide-[#e5e5e5] overflow-y-auto">
              {shown.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => (s.photos ? void start(s) : setNoPhotos(s))} className="flex min-h-16 w-full cursor-pointer items-center gap-4 rounded-[10px] px-2 py-3 text-left hover:bg-[#f5f5f5] focus-visible:outline-2 focus-visible:outline-[#171717]">
                    <span className="w-12 shrink-0 text-[15px] tabular-nums text-[#525252]">{s.time}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-medium">{s.name || "Tanpa nama"}</span>
                      <span className="block text-[14px] text-[#525252]">{describe(s)}</span>
                      {s.due > 0 && <span className="block text-[14px] text-[#92400e]">Belum dibayar di kiosk {rupiah(s.due)}</span>}
                    </span>
                    <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-[#737373]" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {error && <p role="alert" className="mt-3 text-[14px] text-[#b91c1c]">{error}</p>}
      </div>
    </div>,
    document.body,
  );
}
