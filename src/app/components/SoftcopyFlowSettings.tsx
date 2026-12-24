// Admin → Pesan Softcopy: "Alur Softcopy di Kiosk" (does the kiosk ask the customer's WhatsApp
// number after the Story / paid choice, and how it sends) and the sessions the kiosk could not
// deliver yet, which staff can finish with the message form on the same page.
import { useEffect, useState } from "react";
import { MessageCircle, Send, CheckCheck, RefreshCw } from "lucide-react";
import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useSecurity } from "../../context/SecurityContext";

const API = "http://localhost:5000";

type AskPhone = "off" | "optional" | "required";
type Method = "manual" | "gateway";
type Flow = { askPhone: AskPhone; method: Method; gateway: { provider: string; hasToken: boolean } };
export type PendingSoftcopy = { sessionId: string; time: string; customerName: string; phone: string; webViewLink: string; status: string; error: string | null };

const ASK_OPTIONS: { value: AskPhone; label: string; hint: string }[] = [
  { value: "off", label: "Mati", hint: "Seperti sebelumnya: kiosk langsung ke struk, staf kirim dari halaman ini." },
  { value: "optional", label: "Opsional", hint: "Kiosk menanyakan nomor WA, customer boleh melewati." },
  { value: "required", label: "Wajib", hint: "Customer harus mengisi nomor WA sebelum struk muncul." },
];
const METHOD_OPTIONS: { value: Method; label: string; hint: string }[] = [
  { value: "manual", label: "Buka WhatsApp", hint: "Kiosk membuka chat ke nomor customer dengan pesan terisi. Gratis, tapi WhatsApp studio di komputer ini terlihat oleh customer: sebaiknya staf yang menekan Kirim." },
  { value: "gateway", label: "Otomatis (gateway)", hint: "Server mengirim lewat Fonnte tanpa membuka WhatsApp di layar. Butuh akun & token Fonnte (berbayar). Gagal kirim dicoba lagi otomatis." },
];
const STATUS_LABEL: Record<string, string> = {
  waiting_staff: "Link Drive belum siap",
  queued: "Menunggu dikirim ulang",
  expired: "Gagal terkirim",
  link_changed: "Link Drive baru, kirim ulang",
};

const card = "bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 space-y-5";
const muted = "text-[12px] text-[var(--admin-muted,#92989d)]";
const pill = (active: boolean) =>
  `px-3.5 py-2 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
    active
      ? "bg-[#c0d0e7] text-[#111b23] border-[#c0d0e7]"
      : "bg-[var(--admin-card,#1c1f20)] text-[var(--admin-secondary,#c3c7ca)] border-[var(--admin-border,#2a2d2f)] hover:bg-[var(--admin-raised,#292b2f)]"
  }`;
const input = "w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] bg-[var(--admin-card,#1c1f20)] rounded-full text-[13px] outline-none font-mono";

export function SoftcopyFlowSettings({ onUsePending }: { onUsePending: (item: PendingSoftcopy) => void }) {
  // Staff PIN: only the list of sessions to finish; the flow and gateway settings are the owner's.
  const isStaff = useSecurity().role === "staff";
  const [flow, setFlow] = useState<Flow | null>(null);
  const [askPhone, setAskPhone] = useState<AskPhone>("off");
  const [method, setMethod] = useState<Method>("manual");
  const [token, setToken] = useState("");
  const [testPhone, setTestPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [pending, setPending] = useState<PendingSoftcopy[]>([]);

  const load = () => {
    fetch(`${API}/api/softcopy-flow`)
      .then((r) => r.json())
      .then((f: Flow) => {
        setFlow(f);
        setAskPhone(f.askPhone);
        setMethod(f.method);
      })
      .catch(() => {});
  };
  const loadPending = () => {
    fetch(`${API}/api/softcopy/pending`)
      .then((r) => r.json())
      .then((d) => setPending(d.items || []))
      .catch(() => {});
  };
  useEffect(() => {
    load();
    loadPending();
    const t = setInterval(loadPending, 15000);
    return () => clearInterval(t);
  }, []);

  const dirty = flow && (askPhone !== flow.askPhone || method !== flow.method || token.trim() !== "");

  const save = async (extra: Record<string, unknown> = {}) => {
    setSaving(true);
    try {
      const res = await fetch(`${API}/api/softcopy-flow`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ askPhone, method, gateway: { provider: "fonnte", token: token.trim() }, ...extra }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Gagal menyimpan.");
      setFlow(data.flow);
      setAskPhone(data.flow.askPhone);
      setMethod(data.flow.method);
      setToken("");
      notify.success("Alur softcopy disimpan", askPhone === "off" ? "Kiosk tidak menanyakan nomor WhatsApp." : "Berlaku untuk sesi berikutnya di kiosk ini.");
    } catch (err) {
      notify.error("Gagal menyimpan", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const res = await fetch(`${API}/api/softcopy-flow/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: testPhone }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Tes gagal.");
      notify.success("Tes berhasil", data.message);
    } catch (err) {
      notify.error("Tes gagal", err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const markDone = async (id: string) => {
    await fetch(`${API}/api/softcopy/pending/${encodeURIComponent(id)}/done`, { method: "POST" }).catch(() => {});
    loadPending();
  };

  // Staff see this card only when there is something to send.
  if (isStaff && pending.length === 0) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {!isStaff && (
      <div className={`lg:col-span-7 ${card}`}>
        <div className="flex items-start gap-3">
          <MessageCircle size={18} className="mt-0.5 text-[var(--admin-accent-text,#c0d0e7)]" />
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">Alur Softcopy di Kiosk</h2>
            <p className={muted}>
              Setelah customer memilih Story (gratis) atau bayar softcopy, kiosk meminta nomor WhatsApp, mengirim link Drive, lalu menampilkan struk. Teks pesan diambil dari Branding → WhatsApp.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[12px] font-medium text-[var(--admin-secondary,#c3c7ca)]">Minta nomor WhatsApp customer</p>
          <div className="flex flex-wrap gap-2">
            {ASK_OPTIONS.map((o) => (
              <button key={o.value} type="button" className={pill(askPhone === o.value)} onClick={() => setAskPhone(o.value)}>{o.label}</button>
            ))}
          </div>
          <p className={muted}>{ASK_OPTIONS.find((o) => o.value === askPhone)?.hint}</p>
        </div>

        {askPhone !== "off" && (
          <div className="space-y-2">
            <p className="text-[12px] font-medium text-[var(--admin-secondary,#c3c7ca)]">Cara mengirim</p>
            <div className="flex flex-wrap gap-2">
              {METHOD_OPTIONS.map((o) => (
                <button key={o.value} type="button" className={pill(method === o.value)} onClick={() => setMethod(o.value)}>{o.label}</button>
              ))}
            </div>
            <p className={muted}>{METHOD_OPTIONS.find((o) => o.value === method)?.hint}</p>
          </div>
        )}

        {askPhone !== "off" && method === "gateway" && (
          <div className="space-y-3 rounded-xl border border-[var(--admin-border,#2a2d2f)] p-4">
            <div>
              <label className="block mb-1.5 text-[12px] font-medium text-[var(--admin-secondary,#c3c7ca)]">
                Token Fonnte {flow?.gateway.hasToken && <span className={muted}>(tersimpan; isi hanya untuk mengganti)</span>}
              </label>
              <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={flow?.gateway.hasToken ? "••••••••" : "Token dari fonnte.com → Device"} className={input} />
              <p className={`${muted} mt-1`}>Token disimpan hanya di komputer ini (tidak ikut git).</p>
            </div>
            {flow?.gateway.hasToken && (
              <div className="flex gap-2">
                <input type="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value.replace(/[^\d+]/g, ""))} placeholder="Nomor untuk tes, mis. 0812…" className={input} />
                <button type="button" disabled={testing || !testPhone} onClick={test} className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[12px] font-medium border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] disabled:opacity-40">
                  <Send size={13} /> {testing ? "Mengirim…" : "Kirim tes"}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <button type="button" disabled={!dirty || saving} onClick={() => save()} className="px-5 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium disabled:opacity-40">
            {saving ? "Menyimpan…" : "Simpan alur"}
          </button>
        </div>
      </div>
      )}
      <div className={`${isStaff ? "lg:col-span-12" : "lg:col-span-5"} ${card}`}>
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[var(--admin-text,#f4f4f5)]">Belum terkirim dari kiosk</h2>
          <button type="button" onClick={loadPending} className="text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]" aria-label="Muat ulang">
            <RefreshCw size={14} />
          </button>
        </div>
        {pending.length === 0 ? (
          <p className={muted}>Tidak ada. Softcopy yang gagal dikirim kiosk dalam 24 jam terakhir muncul di sini.</p>
        ) : (
          <ul className="space-y-2.5">
            {pending.map((p) => (
              <li key={p.sessionId} className="rounded-xl border border-[var(--admin-border,#2a2d2f)] p-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--admin-text,#f4f4f5)] truncate">{p.customerName || "Customer"} · {p.time}</span>
                  <span className={muted}>{STATUS_LABEL[p.status] || p.status}</span>
                </div>
                <p className={`${muted} font-mono`}>{p.phone}{p.webViewLink ? "" : " · link Drive belum ada (cek antrean upload)"}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={!p.webViewLink} onClick={() => onUsePending(p)} className="px-3 py-1.5 rounded-full text-[12px] font-medium bg-[#c0d0e7] text-[#111b23] disabled:opacity-40">Isi form pesan</button>
                  <button type="button" onClick={() => markDone(p.sessionId)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-medium border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)]">
                    <CheckCheck size={13} /> Sudah dikirim
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
