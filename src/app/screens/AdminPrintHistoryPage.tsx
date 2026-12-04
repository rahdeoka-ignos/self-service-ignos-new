import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useEffect, useState } from "react";
import { AlertTriangle, Ban, Eye, FileText, FolderOpen, Minus, Plus, Printer, RefreshCw, X } from "lucide-react";
import { AdminLayout } from "../components/AdminLayout";
import { usePageTitle } from "../../hooks/usePageTitle";

const API = "http://localhost:5000";

type Status = "submitted" | "failed" | "skipped" | "cancelled";
/** Where a sent print is now in the printer queue (from the server, live). */
type QueueState = "queued" | "printing" | "done" | "unknown" | "untracked" | null;
type Entry = {
  id: string;
  at: string;
  filename: string;
  label: string | null;
  productType: string;
  copies: number | null;
  status: Status;
  error: string | null;
  reprintOf: string | null;
  branch: string | null;
  fileAvailable: boolean;
  job?: { via: "local" | "hub"; printerName: string } | null;
  cancelledAt?: string;
  cancelledWhile?: "queued" | "printing";
  cancelNote?: string;
};
type Counts = { all: number; submitted: number; failed: number; skipped: number; cancelled: number };

const PRODUCT_LABELS: Record<string, string> = {
  "4r": "Foto 4R",
  a4: "Foto A4",
  "keychain-default": "Keychain",
  "keychain-kotak-plastik": "Keychain Kotak Plastik",
  "keychain-kotak-metal": "Keychain Kotak Metal",
  "keychain-oval-metal": "Keychain Oval Metal",
  "keychain-love-metal": "Keychain Love Metal",
  idcard: "ID Card",
  pasfoto: "Pas Foto",
  struk: "Struk",
};

const STATUS_META: Record<Status, { label: string; dot: string }> = {
  submitted: { label: "Terkirim ke printer", dot: "bg-[#9fd8b4]" },
  failed: { label: "Gagal", dot: "bg-[#f18e9a]" },
  skipped: { label: "Tidak dicetak", dot: "bg-[#92989d]" },
  cancelled: { label: "Dibatalkan", dot: "bg-[#e3c08d]" },
};

const TABS: { key: Status | "all"; label: string }[] = [
  { key: "all", label: "Semua" },
  { key: "failed", label: "Gagal" },
  { key: "submitted", label: "Terkirim" },
  { key: "skipped", label: "Tidak Dicetak" },
  { key: "cancelled", label: "Dibatalkan" },
];

const card = "bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl";
const secondaryButton =
  "inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
const primaryButton =
  "inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50";

const formatTime = (iso: string) =>
  `${new Date(iso).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" })} WITA`;

const printerOf = (e: Entry) => (e.job?.via === "hub" ? `pusat print (${e.job.printerName})` : e.job?.printerName || "printer");
const cancellable = (state: QueueState | undefined) => state === "queued" || state === "printing";

/** Small preview fetched through apiFetch so the admin session is sent along. */
function Thumb({ entry, size = 56 }: { entry: Entry; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const isImage = /\.(png|jpe?g|webp)$/i.test(entry.filename);

  useEffect(() => {
    if (!entry.fileAvailable || !isImage) return;
    let url: string | null = null;
    let cancelled = false;
    fetch(`${API}/api/print-log/${entry.id}/thumb`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (blob && !cancelled) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [entry.id, entry.fileAvailable, isImage]);

  return (
    <div
      className="shrink-0 rounded-md border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-canvas,#111114)] overflow-hidden flex items-center justify-center text-[var(--admin-muted,#92989d)]"
      style={{ width: size, height: size * 1.4 }}
    >
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : isImage ? <Printer size={16} /> : <FileText size={16} />}
    </div>
  );
}

export function AdminPrintHistoryPage() {
  usePageTitle("Riwayat Cetak");
  const [tab, setTab] = useState<Status | "all">("all");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [counts, setCounts] = useState<Counts>({ all: 0, submitted: 0, failed: 0, skipped: 0, cancelled: 0 });
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState<Entry | null>(null);
  const [copies, setCopies] = useState(1);
  const [printing, setPrinting] = useState(false);
  // Live queue state of tracked prints, loaded after the list (reading the spooler takes a few seconds).
  const [queueStates, setQueueStates] = useState<Record<string, QueueState>>({});
  const [cancelTarget, setCancelTarget] = useState<{ entry: Entry; state: QueueState } | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadQueue = async () => {
    try {
      const res = await fetch(`${API}/api/print-log/queue`);
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.success) setQueueStates(body.states || {});
    } catch {
      // the list still works; the cancel button just stays hidden
    }
  };

  const load = async (status = tab) => {
    setLoading(true);
    loadQueue();
    try {
      const res = await fetch(`${API}/api/print-log${status === "all" ? "" : `?status=${status}`}`);
      if (!res.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Server masih versi lama. Restart server lalu muat ulang halaman ini.");
      }
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error || "Gagal memuat riwayat cetak.");
      setEntries(body.entries);
      setCounts(body.counts);
    } catch (err) {
      notify.error("Gagal Memuat Riwayat Cetak", err, { id: "print-log-load" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(tab);
  }, [tab]);

  // While a print is still waiting or printing, follow the queue so the button disappears when it is done.
  const following = Object.values(queueStates).some((s) => s === "queued" || s === "printing" || s === "unknown");
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(loadQueue, 5000);
    return () => clearInterval(timer);
  }, [following]);

  const cancelPrint = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    const product = PRODUCT_LABELS[cancelTarget.entry.productType] || cancelTarget.entry.productType;
    try {
      const res = await fetch(`${API}/api/print-log/${cancelTarget.entry.id}/cancel`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.success) {
        notify.success("Cetakan Dibatalkan", `${product}: ${body.message || "dihapus dari antrean printer."}`);
        setCancelTarget(null);
      } else if (res.status === 409) {
        notify.warning("Tidak Bisa Dibatalkan", body.error || "Cetakan ini tidak ada lagi di antrean printer.");
        setCancelTarget(null);
      } else {
        throw new Error(body.error || `Server menolak (HTTP ${res.status}).`);
      }
    } catch (err) {
      notify.error("Gagal Membatalkan Cetakan", err);
    } finally {
      setCancelling(false);
      load(tab);
    }
  };

  // "Lihat": the print file full size in a new window (works from any device that opens this admin).
  const viewFile = async (entry: Entry) => {
    try {
      const res = await fetch(`${API}/api/print-log/${entry.id}/file`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Server menolak (HTTP ${res.status}).`);
      }
      const url = URL.createObjectURL(await res.blob());
      const win = window.open(url, "_blank");
      if (!win) notify.warning("Jendela Diblokir", "Izinkan pop-up untuk halaman admin ini, lalu klik Lihat lagi.");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      notify.error("File Tidak Bisa Dibuka", err);
    }
  };

  // "Tunjukkan di folder": File Explorer / Finder on the kiosk computer, with the file selected.
  const revealInFolder = async (entry: Entry) => {
    try {
      const res = await fetch(`${API}/api/print-log/${entry.id}/reveal`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || `Server menolak (HTTP ${res.status}).`);
      notify.success("Folder Dibuka", `File Explorer terbuka di komputer ${body.computer}.`);
    } catch (err) {
      notify.error("Folder Tidak Bisa Dibuka", err);
    }
  };

  const openReprint = (entry: Entry) => {
    setTarget(entry);
    setCopies(entry.copies && entry.copies > 0 ? entry.copies : 1);
  };

  const reprint = async () => {
    if (!target) return;
    setPrinting(true);
    const product = PRODUCT_LABELS[target.productType] || target.productType;
    const toastId = notify.loading(`Mencetak ulang ${product}...`);
    try {
      const res = await fetch(`${API}/api/print-log/${target.id}/reprint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ copies }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) throw new Error(body.error || `Server menolak (HTTP ${res.status}).`);
      if (body.printStatus === "skipped") {
        notify.warning("Tidak Dicetak", `Belum ada profil printer untuk ${product}. File tetap tersimpan.`, { id: toastId });
      } else {
        notify.success("Cetak Ulang Terkirim", `${product} × ${copies} dikirim ke printer.`, { id: toastId });
      }
      setTarget(null);
    } catch (err) {
      notify.error("Cetak Ulang Gagal", err, { id: toastId });
    } finally {
      setPrinting(false);
      load(tab);
    }
  };

  return (
    <AdminLayout>
      <div className="w-full px-5 pb-8 pt-3 lg:px-[34px] space-y-7 text-[13px]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[var(--admin-border,#2a2d2f)]">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">Operasional Cetak</p>
            <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] leading-[1.25] mt-1.5">Riwayat Cetak</h1>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.8] mt-1 max-w-2xl">
              Semua cetakan dari komputer ini. Cetak ulang hasil yang gagal atau kurang, selama filenya masih tersimpan (sesuai masa simpan arsip).
              Cetakan yang masih antre bisa dibatalkan; yang sudah keluar dari printer tidak.
            </p>
          </div>
          <button type="button" onClick={() => load(tab)} disabled={loading} className={secondaryButton}>
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {loading ? "Memuat..." : "Segarkan"}
          </button>
        </div>

        <div className="flex gap-6 border-b border-[var(--admin-border,#2a2d2f)]" role="tablist">
          {TABS.map(({ key, label }) => {
            const active = tab === key;
            const count = counts[key];
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className={`pb-2.5 -mb-px text-[13px] cursor-pointer transition-colors border-b-2 ${
                  active
                    ? "border-[#c0d0e7] text-[var(--admin-text,#f4f4f5)] font-semibold"
                    : "border-transparent text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-secondary,#c3c7ca)]"
                }`}
              >
                {label}
                <span className="ml-1.5 font-mono text-[11px] text-[var(--admin-muted,#92989d)]">{count}</span>
              </button>
            );
          })}
        </div>

        {entries.length === 0 ? (
          <div className={`${card} p-10 text-center text-[var(--admin-muted,#92989d)]`}>
            {loading ? "Memuat riwayat..." : tab === "failed" ? "Tidak ada cetakan yang gagal." : tab === "cancelled" ? "Tidak ada cetakan yang dibatalkan." : "Belum ada riwayat cetak di komputer ini."}
          </div>
        ) : (
          <div className={`${card} divide-y divide-[var(--admin-border,#2a2d2f)]`}>
            {entries.map((e) => {
              const meta = STATUS_META[e.status];
              const queueState = e.status === "submitted" ? queueStates[e.id] : undefined;
              return (
                <div key={e.id} className="flex flex-wrap items-center gap-4 p-4">
                  <Thumb entry={e} />
                  <div className="min-w-[14rem] flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[var(--admin-text,#f4f4f5)]">{PRODUCT_LABELS[e.productType] || e.productType}</span>
                      {e.copies ? <span className="text-[var(--admin-muted,#92989d)]">× {e.copies}</span> : null}
                      {e.reprintOf && <span className="text-[11px] px-2 py-0.5 rounded-full border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)]">Cetak ulang</span>}
                    </div>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate" title={e.filename}>
                      {formatTime(e.at)} · {e.filename}
                    </p>
                    <p className="text-[12px] mt-1 flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />
                      <span className={e.status === "failed" ? "text-[var(--admin-pending,#d7b8d6)]" : "text-[var(--admin-secondary,#c3c7ca)]"}>
                        {meta.label}
                        {e.status === "cancelled" && e.cancelledAt ? ` ${formatTime(e.cancelledAt)}` : ""}
                        {e.error ? `: ${e.error}` : ""}
                      </span>
                    </p>
                    {e.status === "cancelled" && e.cancelNote && (
                      <p className="text-[12px] mt-0.5 text-[var(--admin-muted,#92989d)]">{e.cancelNote}</p>
                    )}
                    {queueState === "queued" && (
                      <p className="text-[12px] mt-0.5 text-[var(--admin-muted,#92989d)]">Masih antre di {printerOf(e)}</p>
                    )}
                    {queueState === "printing" && (
                      <p className="text-[12px] mt-0.5 text-[var(--admin-pending,#d7b8d6)]">Sedang dicetak di {printerOf(e)}</p>
                    )}
                    {queueState === "untracked" && (
                      <p className="text-[12px] mt-0.5 text-[var(--admin-muted,#92989d)]">
                        Tidak bisa dibatalkan dari sini: nomor antrean cetakan ini tidak tercatat (pusat print belum diperbarui, atau dikirim
                        sebelum versi ini). Hentikan dengan tombol ⊘ di printer.
                      </p>
                    )}
                    {queueState === "unknown" && (
                      <p className="text-[12px] mt-0.5 text-[var(--admin-muted,#92989d)]">Status antrean {printerOf(e)} belum terbaca</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {cancellable(queueState) && (
                      <button
                        type="button"
                        onClick={() => setCancelTarget({ entry: e, state: queueState ?? null })}
                        title="Hapus cetakan ini dari antrean printer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#f18e9a]/40 text-[#f18e9a] hover:bg-[#f18e9a]/10 text-[12px] font-medium transition-colors cursor-pointer"
                      >
                        <Ban size={13} /> Batalkan cetak
                      </button>
                    )}
                    {e.fileAvailable && (
                      <>
                        <button type="button" onClick={() => viewFile(e)} title="Lihat file cetak ukuran penuh" className={secondaryButton}>
                          <Eye size={13} /> Lihat
                        </button>
                        <button type="button" onClick={() => revealInFolder(e)} title="Buka File Explorer / Finder di komputer kiosk ini, dengan file ini terpilih" className={secondaryButton}>
                          <FolderOpen size={13} /> Tunjukkan di folder
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => openReprint(e)}
                      disabled={!e.fileAvailable}
                      title={e.fileAvailable ? "Cetak ulang file ini" : "File sudah dihapus (melewati masa simpan arsip)"}
                      className={secondaryButton}
                    >
                      <Printer size={13} />
                      {e.fileAvailable ? "Cetak Ulang" : "File sudah dihapus"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {cancelTarget && (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-labelledby="cancel-print-title">
            <div className={`${card} shadow-xl max-w-md w-full`}>
              <div className="flex items-center justify-between p-5 pb-3">
                <h2 id="cancel-print-title" className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)]">Batalkan Cetakan Ini?</h2>
                <button type="button" onClick={() => setCancelTarget(null)} disabled={cancelling} className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-[var(--admin-raised,#292b2f)] text-[var(--admin-muted,#92989d)] cursor-pointer" aria-label="Tutup">
                  <X size={15} />
                </button>
              </div>
              <div className="px-5 pb-3 flex gap-4">
                <Thumb entry={cancelTarget.entry} size={64} />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-[var(--admin-text,#f4f4f5)]">
                    {PRODUCT_LABELS[cancelTarget.entry.productType] || cancelTarget.entry.productType}
                    {cancelTarget.entry.copies ? ` × ${cancelTarget.entry.copies}` : ""}
                  </p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{formatTime(cancelTarget.entry.at)}</p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] break-all">{cancelTarget.entry.filename}</p>
                </div>
              </div>
              <div className="px-5 pb-4 space-y-3 text-[13px] leading-relaxed text-[var(--admin-secondary,#c3c7ca)]">
                {cancelTarget.state === "printing" ? (
                  <div className="flex gap-2.5 rounded-xl bg-[var(--admin-alert,#3b2d3c)] p-3 text-[var(--admin-pending,#d7b8d6)]">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <p>
                      Printer <b>sedang mencetak</b> ini. Lembar yang sudah ditarik printer kemungkinan tetap keluar, dan kertas yang sudah keluar tidak bisa
                      ditarik kembali. Untuk menghentikannya, tutup tray keluaran atau matikan printer dulu, baru batalkan.
                    </p>
                  </div>
                ) : (
                  <p>
                    Cetakan ini masih menunggu di antrean {printerOf(cancelTarget.entry)} dan akan dihapus sebelum dicetak. Kalau printer mulai menarik kertas
                    tepat saat dibatalkan, satu lembar masih bisa keluar.
                  </p>
                )}
                <p className="text-[12px] text-[var(--admin-muted,#92989d)]">
                  Riwayat mencatatnya sebagai "Dibatalkan" beserta waktunya.
                  {cancelTarget.entry.fileAvailable ? " File tetap tersimpan dan bisa dicetak ulang." : ""} Stok kertas tidak dikembalikan otomatis;
                  sesuaikan di Admin → Printer bila perlu.
                </p>
              </div>
              <div className="flex gap-2.5 p-4 pt-0">
                <button type="button" onClick={() => setCancelTarget(null)} disabled={cancelling} className={`${secondaryButton} flex-1 justify-center`}>
                  Jangan batalkan
                </button>
                <button
                  type="button"
                  onClick={cancelPrint}
                  disabled={cancelling}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Ban size={13} />
                  {cancelling ? "Membatalkan..." : "Ya, batalkan cetak"}
                </button>
              </div>
            </div>
          </div>
        )}

        {target && (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
            <div className={`${card} shadow-xl max-w-sm w-full`}>
              <div className="flex items-center justify-between p-5 pb-3">
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)]">Cetak Ulang</h2>
                <button type="button" onClick={() => setTarget(null)} className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-[var(--admin-raised,#292b2f)] text-[var(--admin-muted,#92989d)] cursor-pointer" aria-label="Tutup">
                  <X size={15} />
                </button>
              </div>
              <div className="px-5 pb-2 flex gap-4">
                <Thumb entry={target} size={88} />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-[var(--admin-text,#f4f4f5)]">{PRODUCT_LABELS[target.productType] || target.productType}</p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{formatTime(target.at)}</p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] break-all">{target.filename}</p>
                </div>
              </div>
              <div className="px-5 py-4 flex items-center justify-between">
                <span className="text-[12px] font-medium text-[var(--admin-secondary,#c3c7ca)]">Jumlah salinan</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setCopies((c) => Math.max(1, c - 1))} disabled={copies <= 1} className="w-8 h-8 rounded-full border border-[var(--admin-border,#2a2d2f)] inline-flex items-center justify-center text-[var(--admin-secondary,#c3c7ca)] cursor-pointer disabled:opacity-40" aria-label="Kurangi salinan">
                    <Minus size={13} />
                  </button>
                  <span className="w-8 text-center font-mono text-[15px] text-[var(--admin-text,#f4f4f5)]">{copies}</span>
                  <button type="button" onClick={() => setCopies((c) => Math.min(20, c + 1))} disabled={copies >= 20} className="w-8 h-8 rounded-full border border-[var(--admin-border,#2a2d2f)] inline-flex items-center justify-center text-[var(--admin-secondary,#c3c7ca)] cursor-pointer disabled:opacity-40" aria-label="Tambah salinan">
                    <Plus size={13} />
                  </button>
                </div>
              </div>
              <div className="flex gap-2.5 p-4 pt-0">
                <button type="button" onClick={() => setTarget(null)} className={`${secondaryButton} flex-1 justify-center`}>Batal</button>
                <button type="button" onClick={reprint} disabled={printing} className={`${primaryButton} flex-1`}>
                  <Printer size={13} />
                  {printing ? "Mengirim..." : `Cetak ${copies} Lembar`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
