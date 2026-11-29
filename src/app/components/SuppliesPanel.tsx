import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useState } from "react";
import { X } from "lucide-react";
import type { PaperStock, PrinterStatusInfo, SuppliesInfo } from "../../types/printer";

const API = "http://localhost:5000";
const QUICK_SHEETS = [20, 50, 100];

const card = "bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl";
const inputClass =
  "w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] text-[var(--admin-text,#f4f4f5)] transition-colors font-mono";
const secondaryButton =
  "inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
const primaryButton =
  "inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50";

const formatDate = (iso: string) => new Date(iso).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function stockTone(stock: PaperStock) {
  if (stock.sheets === 0) return { dot: "bg-[#f18e9a]", text: "Diperkirakan habis" };
  if (stock.sheets <= stock.lowAt) return { dot: "bg-[#f0c36a]", text: "Hampir habis" };
  return { dot: "bg-[#9fd8b4]", text: "Cukup" };
}

/**
 * Paper counted per printer profile + ink reported by the driver.
 * readOnly: this kiosk prints through the print hub, so stock is managed there.
 */
export function SuppliesPanel({
  supplies,
  printers,
  readOnly,
  onChanged,
}: {
  supplies?: SuppliesInfo;
  printers: PrinterStatusInfo[];
  readOnly?: boolean;
  onChanged?: () => void;
}) {
  const [editing, setEditing] = useState<{ profileId: string; label: string } | null>(null);
  const [sheets, setSheets] = useState("100");
  const [lowAt, setLowAt] = useState("15");
  const [saving, setSaving] = useState(false);

  const paper = supplies?.paper ?? [];
  const usedPrinters = printers.filter((p) => p.profiles.length > 0);

  const openRefill = (profileId: string, label: string, stock: PaperStock | null) => {
    setEditing({ profileId, label });
    setSheets(String(stock?.refilledSheets ?? 100));
    setLowAt(String(stock?.lowAt ?? 15));
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/paper-stock/${encodeURIComponent(editing.profileId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheets: Number(sheets), lowAt: Number(lowAt) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || `Server menolak (HTTP ${res.status}).`);
      notify.success("Stok Kertas Dicatat", `${editing.label}: ${body.stock.sheets} lembar, peringatan saat ≤ ${body.stock.lowAt}.`);
      setEditing(null);
      onChanged?.();
    } catch (err) {
      notify.error("Gagal Mencatat Stok Kertas", err);
    } finally {
      setSaving(false);
    }
  };

  const stopTracking = async () => {
    if (!editing) return;
    const res = await fetch(`${API}/api/paper-stock/${encodeURIComponent(editing.profileId)}`, { method: "DELETE" });
    if (res.ok) notify.info("Pemantauan Kertas Dihentikan", editing.label);
    else notify.error("Gagal Menghentikan Pemantauan", `HTTP ${res.status}`);
    setEditing(null);
    onChanged?.();
  };

  return (
    <div className={`${card} p-5 space-y-5 text-[13px]`}>
      <div>
        <h2 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">Kertas &amp; Tinta</h2>
        <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 max-w-3xl leading-relaxed">
          Sisa kertas dihitung otomatis setiap cetakan berhasil dikirim (1 salinan = 1 lembar); catat jumlahnya setiap kali mengisi ulang.
          Level tinta dibaca dari driver printer bila printer melaporkannya.
        </p>
        {readOnly && (
          <p className="text-[12px] text-[var(--admin-secondary,#c3c7ca)] mt-2">Kiosk ini mencetak lewat pusat print — isi ulang kertas dicatat di Admin komputer pusat print.</p>
        )}
      </div>

      {/* ── Paper ── */}
      <div className="space-y-2.5">
        <p className="text-[12px] font-medium tracking-[0.08em] uppercase text-[var(--admin-muted,#92989d)]">Kertas</p>
        {paper.length === 0 ? (
          <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Belum ada profil printer.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {paper.map(({ profileId, label, printerName, stock }) => {
              const tone = stock ? stockTone(stock) : null;
              const pct = stock && stock.refilledSheets > 0 ? Math.min(100, Math.round((stock.sheets / stock.refilledSheets) * 100)) : 0;
              return (
                <div key={profileId} className="rounded-xl border border-[var(--admin-border,#2a2d2f)] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--admin-text,#f4f4f5)] truncate">{label}</p>
                      <p className="text-[11px] text-[var(--admin-muted,#92989d)] truncate">{printerName}</p>
                    </div>
                    <button type="button" disabled={readOnly} onClick={() => openRefill(profileId, label, stock)} className={`${secondaryButton} shrink-0`}>
                      {stock ? "Isi Ulang" : "Mulai Pantau"}
                    </button>
                  </div>
                  {stock && tone ? (
                    <>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[24px] font-semibold font-mono text-[var(--admin-text,#f4f4f5)]">{stock.sheets}</span>
                        <span className="text-[12px] text-[var(--admin-muted,#92989d)]">lembar tersisa</span>
                        <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-[var(--admin-secondary,#c3c7ca)]">
                          <span className={`w-2 h-2 rounded-full ${tone.dot}`} /> {tone.text}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--admin-raised,#292b2f)] overflow-hidden">
                        <div className={`h-full rounded-full ${tone.dot}`} style={{ width: `${pct}%` }} />
                      </div>
                      <p className="text-[11px] text-[var(--admin-muted,#92989d)]">
                        Diisi {stock.refilledSheets} lembar · {formatDate(stock.refilledAt)} · peringatan saat ≤ {stock.lowAt}
                      </p>
                    </>
                  ) : (
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Belum dipantau. Klik Mulai Pantau lalu isi jumlah kertas di printer.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Ink ── */}
      <div className="space-y-2.5">
        <p className="text-[12px] font-medium tracking-[0.08em] uppercase text-[var(--admin-muted,#92989d)]">Tinta</p>
        {usedPrinters.length === 0 ? (
          <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Belum ada printer yang dipakai profil.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {usedPrinters.map((p) => (
              <div key={p.name} className="rounded-xl border border-[var(--admin-border,#2a2d2f)] p-4 space-y-2.5">
                <p className="font-semibold text-[var(--admin-text,#f4f4f5)] truncate">{p.name}</p>
                {p.ink && p.ink.length > 0 ? (
                  p.ink.map((m) => (
                    <div key={m.name} className="flex items-center gap-3 text-[12px]">
                      <span className="w-[104px] shrink-0 text-[var(--admin-secondary,#c3c7ca)] truncate">{m.name}</span>
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--admin-raised,#292b2f)] overflow-hidden">
                        <div
                          className="h-full rounded-full opacity-80"
                          style={{ width: `${m.level ?? (m.someRemaining ? 50 : 0)}%`, background: m.color ?? "#c0d0e7" }}
                        />
                      </div>
                      <span className="w-[64px] shrink-0 text-right font-mono text-[var(--admin-text,#f4f4f5)]">
                        {m.level !== null ? `${m.level}%` : m.someRemaining ? "ada sisa" : "—"}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] leading-relaxed">
                    Printer tidak melaporkan level tinta ke sistem (umum pada printer tangki tinta dan di Windows). Cek tangki tinta langsung di printer.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className={`${card} shadow-xl max-w-sm w-full`}>
            <div className="flex items-center justify-between p-5 pb-3">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)]">Catat Isi Ulang Kertas</h2>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{editing.label}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-[var(--admin-raised,#292b2f)] text-[var(--admin-muted,#92989d)] cursor-pointer" aria-label="Tutup">
                <X size={15} />
              </button>
            </div>
            <div className="px-5 pb-2 space-y-3">
              <label className="block">
                <span className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">Jumlah kertas sekarang (lembar)</span>
                <input type="number" min={0} max={5000} value={sheets} onChange={(e) => setSheets(e.target.value)} className={inputClass} />
              </label>
              <div className="flex gap-2">
                {QUICK_SHEETS.map((n) => (
                  <button key={n} type="button" onClick={() => setSheets(String(n))} className={`${secondaryButton} flex-1`}>
                    {n}
                  </button>
                ))}
              </div>
              <label className="block">
                <span className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">Ingatkan saat tersisa (lembar)</span>
                <input type="number" min={0} max={500} value={lowAt} onChange={(e) => setLowAt(e.target.value)} className={inputClass} />
              </label>
              <button type="button" onClick={stopTracking} className="text-[11px] text-[var(--admin-muted,#92989d)] underline cursor-pointer">
                Hentikan pemantauan kertas untuk profil ini
              </button>
            </div>
            <div className="flex gap-2.5 p-4">
              <button type="button" onClick={() => setEditing(null)} className={`${secondaryButton} flex-1`}>Batal</button>
              <button type="button" onClick={save} disabled={saving || sheets === ""} className={`${primaryButton} flex-1`}>
                {saving ? "Menyimpan..." : "Simpan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
