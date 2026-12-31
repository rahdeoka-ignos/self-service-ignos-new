import { useMemo, useState } from "react";
import { ArrowUpRight, RefreshCw, Search, Undo2 } from "lucide-react";
import { billRequest, PAY_LABELS, rupiah } from "../../utils/sessionBill";
import { sessionLabel } from "../../utils/sessionRates";
import { notify } from "../../utils/notify";
import type { SessionRecord } from "../../types/session";
import { CancelPaymentDialog } from "./CancelPaymentDialog";
import { KeepsakeDialog } from "./KeepsakeDialog";
import { SessionPayDialog } from "./SessionPayDialog";
import { TillCard } from "./TillCard";

/** A booth of this cashier computer (print hub). `problem`: why its sessions are not in the list. */
export interface BoothOfCashier { id: string; name: string; problem: "offline" | "outdated" | null }

interface Props {
  /** The booths of this computer; empty when it has none. */
  booths: BoothOfCashier[];
  /** Today's sessions of this computer and its booths. */
  sessions: SessionRecord[];
  loading: boolean;
  /** Does this studio have a booking web? Its Kasir then takes the sales without a photo session. */
  web: boolean;
  /** Address of the booking web, "" when unknown. */
  site: string;
  /** The booking web does not answer now. */
  offline: boolean;
  onRefresh: () => Promise<void>;
  onReceipt: (s: SessionRecord) => Promise<void>;
  /** Opens the form for sales by hand; with a booking web only while that cannot be opened. */
  onByHand: () => void;
}

const button = "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--admin-border-interactive,#34373b)] px-3.5 py-2 text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] hover:bg-[var(--admin-raised,#292b2f)] disabled:cursor-not-allowed disabled:opacity-60";
const primary = "inline-flex cursor-pointer items-center justify-center rounded-lg bg-[var(--admin-text,#f4f4f5)] px-3.5 py-2 text-[13px] font-medium text-[var(--admin-canvas,#111114)]";
const small = "mt-0.5 block text-[12px] text-[var(--admin-muted,#92989d)]";
const DOTS = { warn: "bg-[#d9a441]", good: "bg-[#5d9471]", bad: "bg-[#c95c5c]", idle: "bg-[#8a8f94]" };

const ownName = (s: SessionRecord) => (s.customerName === "Customer" ? "" : s.customerName);
const nameOf = (s: SessionRecord) => ownName(s) || s.booking?.name || "Tanpa nama";
const SERVICES: Record<string, string> = { "photo-box": "Photo Box", "photo-studio": "Photo Studio" };
function packageOf(s: SessionRecord): string {
  if (s.booking) return `${s.booking.product} · ${s.peopleCount} orang`;
  if (s.source !== "kiosk" && s.items?.length) return s.items.map((i) => i.name).join(", ");
  const label = sessionLabel(s).replace("Orang", "orang");
  return s.extraOf || s.addonsOnly || s.serviceName ? label : [SERVICES[s.serviceId ?? ""], label].filter(Boolean).join(" · ");
}
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
const isOpen = (s: SessionRecord) => s.bill?.state === "open";

function statusOf(s: SessionRecord): { dot: keyof typeof DOTS; label: string; note?: string } {
  const p = s.payment;
  if (p) {
    const label = p.method ? `Lunas · ${PAY_LABELS[p.method]}` : "Lunas saat booking";
    if (p.status === "refused") return { dot: "bad", label, note: "Nota ditolak web" };
    return { dot: "good", label, note: p.status === "pending" ? "Nota menunggu web" : undefined };
  }
  if (s.source !== "kiosk") return { dot: "good", label: `Lunas · ${PAY_LABELS[s.paymentMethod ?? "cash"]}`, note: "Dicatat manual" };
  if (s.bill?.state === "web") return { dot: "good", label: "Selesai di web" };
  if (s.bill?.state === "free") return { dot: "idle", label: "Tidak ada tagihan" };
  return s.bill?.due === 0 ? { dot: "warn", label: "Belum ada nota", note: "Lunas saat booking" } : { dot: "warn", label: "Belum dibayar" };
}

/** Admin → Kasir: staff take the payments of today's sessions, unpaid ones first. */
export function SessionPayments({ booths, sessions, loading, web, site, offline, onRefresh, onReceipt, onByHand }: Props) {
  const [search, setSearch] = useState("");
  const [paying, setPaying] = useState<SessionRecord | null>(null);
  const [choosing, setChoosing] = useState<SessionRecord | null>(null);
  const [cancelling, setCancelling] = useState<SessionRecord | null>(null);

  const unpaid = sessions.filter((s) => isOpen(s) && s.bill!.due > 0);
  const due = unpaid.reduce((sum, s) => sum + s.bill!.due, 0);
  const noReceipt = sessions.filter(isOpen).length - unpaid.length;
  const missing = booths.filter((b) => b.problem);
  const refused = sessions.filter((s) => s.payment?.status === "refused");
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const found = q ? sessions.filter((s) => [nameOf(s), s.booth?.name, s.payment?.number, s.invoiceNumber, s.customerPhone, s.time].some((v) => v?.toLowerCase().includes(q))) : sessions;
    return [...found.filter(isOpen), ...found.filter((s) => !isOpen(s))];
  }, [sessions, search]);

  const settleRefused = async (s: SessionRecord, action: "retry" | "done") => {
    try {
      const { payment } = await billRequest(s, action, {});
      if (payment?.status === "sent") notify.success("Nota Terkirim", `Nota ${payment.number} sudah ada di web.`);
      else if (payment?.status === "refused") notify.error("Nota Masih Ditolak", payment.error || "");
    } catch (err) {
      notify.error("Nota Belum Terkirim", err instanceof Error ? err.message : String(err));
    }
    void onRefresh();
  };
  const showReceipt = (s: SessionRecord) => onReceipt(s).catch((err) => notify.error("Struk Belum Bisa Dibuka", err instanceof Error ? err.message : String(err)));

  return (
    <div className="w-full space-y-6 px-5 pb-8 pt-3 lg:px-[34px]">
      <header className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div>
          <h1 className="text-[28px] font-semibold leading-[1.25] tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] sm:text-[30px]">Pembayaran sesi</h1>
          <p className="mt-1 text-[13px] text-[var(--admin-muted,#92989d)]">{booths.length ? "Sesi foto hari ini di semua booth" : "Sesi foto hari ini di komputer ini"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] text-[var(--admin-muted,#92989d)]">{!web ? "Penjualan yang tidak lewat kiosk" : offline ? "Kasir web sedang tidak bisa dibuka" : "Penjualan tanpa sesi foto"}</span>
          {!web || offline
            ? <button type="button" onClick={onByHand} className={button}>{web ? "Catat penjualan di sini" : "Catat penjualan"}</button>
            : site
              ? <a href={`${site.replace(/\/+$/, "")}/cashierAdmin`} target="_blank" rel="noreferrer" className={button}>Buka Kasir web<ArrowUpRight size={14} aria-hidden="true" /></a>
              : <span className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)]">Kasir web</span>}
        </div>
      </header>

      <TillCard />

      {refused.map((s) => (
        <div key={s.id} role="alert" className="flex flex-col gap-3 rounded-xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-raised,#292b2f)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-[13px]">
            <p className="font-medium text-[var(--admin-text,#f4f4f5)]">Nota belum masuk web · {nameOf(s)} · {s.booth && `${s.booth.name} · `}{s.time} · {rupiah(s.payment!.amount)}</p>
            <p className="mt-0.5 text-[12px] text-[var(--admin-secondary,#c3c7ca)]">{s.payment!.error}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={() => void settleRefused(s, "retry")} className={button}>Kirim lagi</button>
            <button type="button" onClick={() => void settleRefused(s, "done")} className={button}>Sudah dibuat di web</button>
          </div>
        </div>
      ))}

      <section aria-label="Sesi hari ini" className="overflow-hidden rounded-2xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)]">
        <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <p className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)]">
            {unpaid.length ? <>{unpaid.length} belum dibayar <span className="font-normal text-[var(--admin-muted,#92989d)]">· {rupiah(due)}</span></> : noReceipt ? `${noReceipt} belum ada nota` : sessions.length ? "Semua sudah dibayar" : "Belum ada sesi"}
          </p>
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search size={14} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--admin-muted,#92989d)]" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama atau nota" aria-label="Cari nama atau nota"
                className="w-56 rounded-lg border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-canvas,#111114)] py-2 pl-9 pr-3 text-[13px] text-[var(--admin-text,#f4f4f5)] outline-none focus:border-[var(--admin-focus,#c0d0e7)]" />
            </div>
            <button type="button" onClick={() => void onRefresh()} disabled={loading} aria-label="Muat ulang" title="Muat ulang" className={`${button} !px-2.5`}><RefreshCw size={14} className={loading ? "animate-spin" : ""} /></button>
          </div>
        </div>

        {missing.length > 0 && (
          <p role="status" className="border-t border-[var(--admin-border,#2a2d2f)] px-5 py-3 text-[13px] text-[var(--admin-secondary,#c3c7ca)]">
            {missing.map((b) => `${b.name} ${b.problem === "outdated" ? "perlu update" : "offline"}`).join(" · ")}. Sesinya belum tampil di sini.
          </p>
        )}

        {rows.length === 0 ? (
          <p className="border-t border-[var(--admin-border,#2a2d2f)] py-14 text-center text-[14px] text-[var(--admin-muted,#92989d)]">
            {search.trim() ? "Tidak ketemu." : "Sesi muncul di sini setelah customer selesai di kiosk."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[14px]">
              <thead>
                <tr className="border-y border-[var(--admin-border,#2a2d2f)] text-[12px] text-[var(--admin-muted,#92989d)]">
                  {["Jam", "Customer", "Paket", "Status"].map((h) => <th key={h} className="px-3 xl:px-5 py-3 font-medium">{h}</th>)}
                  <th className="px-3 xl:px-5 py-3 text-right font-medium">Tagihan</th>
                  <th className="px-3 xl:px-5 py-3"><span className="sr-only">Aksi</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--admin-border,#2a2d2f)]">
                {rows.map((s) => {
                  const status = statusOf(s);
                  const lastVoid = s.paymentVoids?.at(-1);
                  const extras = (s.miscAddons || []).map((m) => `${m.name}${m.qty > 1 ? ` × ${m.qty}` : ""}`);
                  return (
                    <tr key={s.id} className="align-top text-[var(--admin-text,#f4f4f5)]">
                      <td className="whitespace-nowrap px-3 xl:px-5 py-3.5 tabular-nums">{s.time}{booths.length > 0 && <span className={small}>{s.booth?.name ?? "Komputer ini"}</span>}</td>
                      <td className="px-3 xl:px-5 py-3.5">
                        <span className="font-medium">{nameOf(s)}</span>
                        {s.customerPhone && <span className={`${small} tabular-nums`}>{s.customerPhone}</span>}
                      </td>
                      <td className="px-3 xl:px-5 py-3.5">
                        {packageOf(s)}
                        {(s.booking || extras.length > 0) && <span className={small}>{[s.booking && `Booking ${s.booking.time}`, ...extras].filter(Boolean).join(" · ")}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 xl:px-5 py-3.5">
                        <span className="inline-flex items-center gap-2"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${DOTS[status.dot]}`} />{status.label}</span>
                        {(status.note || s.payment) && <span className={small}>{status.note ?? s.payment!.number}</span>}
                        {lastVoid && <span className={`${small} max-w-[220px] whitespace-normal`}>Dibatalkan {timeOf(lastVoid.at)} · {lastVoid.reason}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 xl:px-5 py-3.5 text-right tabular-nums">
                        <span className="font-semibold">{rupiah(isOpen(s) ? s.bill!.due : s.totalPrice)}</span>
                        {isOpen(s) && s.bill!.due > 0 && s.bill!.paid > 0 && <span className={small}>DP {rupiah(s.bill!.paid)}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 xl:px-5 py-3 text-right">
                        {!isOpen(s) && s.keepsake?.state === "empty" && <button type="button" onClick={() => setChoosing(s)} className={`${button} mr-2`}>Pilih foto</button>}
                        {isOpen(s)
                          ? <button type="button" onClick={() => setPaying(s)} className={primary}>{s.bill!.due > 0 ? <>Terima<span className="hidden xl:inline">&nbsp;pembayaran</span></> : "Buat struk"}</button>
                          : (s.payment || s.source !== "kiosk") && (
                            <span className="inline-flex items-center gap-2">
                              <button type="button" onClick={() => void showReceipt(s)} className={button}>Lihat struk</button>
                              {s.payment
                                ? <button type="button" onClick={() => setCancelling(s)} aria-label={`Batalkan pembayaran ${nameOf(s)}`} title="Batalkan pembayaran" className={`${button} !px-2.5`}><Undo2 size={14} aria-hidden="true" /></button>
                                : <span aria-hidden="true" className="w-[36px]" />}
                            </span>
                          )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {cancelling && (
        <CancelPaymentDialog
          session={cancelling}
          name={nameOf(cancelling)}
          payment={cancelling.payment!}
          onClose={() => { setCancelling(null); void onRefresh(); }}
        />
      )}
      {choosing && <KeepsakeDialog session={choosing} name={nameOf(choosing)} onClose={() => setChoosing(null)} onSaved={() => void onRefresh()} />}
      {paying && (
        <SessionPayDialog
          session={paying}
          customerName={ownName(paying)}
          customerPhone={paying.customerPhone}
          askPin={false}
          onClose={() => { setPaying(null); void onRefresh(); }}
          onChange={() => {}}
        />
      )}
    </div>
  );
}
