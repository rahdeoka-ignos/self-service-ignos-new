// Kirim Softcopy: after the Story / paid-softcopy choice the customer types their WhatsApp number
// and the Drive link goes to it, then the receipt (Complete page) shows. Turned on and set up in
// Admin → Pesan Softcopy → Alur Softcopy di Kiosk (backend/softcopySend.js).
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ChevronRight, Delete, Loader2, MessageCircle, ExternalLink } from "lucide-react";
import { apiFetch as fetch } from "../../../utils/api";
import { Navigation } from "../../components/Navigation";
import { BrutalistButton } from "../../components/BrutalistButton";
import { WosetArtwork } from "../../components/WosetArtwork";
import { useKioskTheme } from "../../../context/KioskThemeContext";
import { usePricing } from "../../../context/PricingContext";
import { isIllustratedPack } from "../../../utils/illustratedTheme";
import { inDesktopKiosk } from "../../../utils/desktopApp.js";
import { SOFTCOPY_SEND_KEY, RECEIPT_DONE_KEY, DRIVE_LINK_KEY } from "../../../utils/sessionTracker";
import { buildSessionSummary, finishSession, maskPhone } from "../../../utils/sessionFinish";
import { FALLBACK_STUDIO_NAME } from "../../../utils/studioIdentity";

type Flow = { askPhone: "off" | "optional" | "required"; method: "manual" | "gateway" };

// Same rule as normalizePhone in backend/softcopySend.js.
function validPhone(digits: string) {
  const intl = digits.startsWith("0") ? "62" + digits.slice(1) : digits.startsWith("8") ? "62" + digits : digits;
  return /^628\d{7,11}$/.test(intl);
}

/** 081234567890 → "0812 3456 7890" while typing. */
const groupDigits = (d: string) => d.replace(/(\d{4})(?=\d)/g, "$1 ");

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];

export function SoftcopySend() {
  const location = useLocation();
  const navigate = useNavigate();
  const { theme } = useKioskTheme();
  const illustrated = isIllustratedPack(theme.assetPack);
  const { pricing } = usePricing();

  const [flow, setFlow] = useState<Flow | null>(null);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Normal browser only: WhatsApp did not open by itself (pop-up blocked).
  const [manualLink, setManualLink] = useState<string | null>(null);
  // The receipt printed and the session was saved (also after a reload of this page).
  const [committed, setCommitted] = useState(() => Boolean(sessionStorage.getItem(RECEIPT_DONE_KEY) || sessionStorage.getItem(DRIVE_LINK_KEY)));

  useEffect(() => {
    fetch("http://localhost:5000/api/softcopy-flow")
      .then((r) => r.json())
      .then((f: Flow) => {
        if (f.askPhone === "off") navigate("/complete", { state: location.state, replace: true });
        else setFlow(f);
      })
      .catch(() => navigate("/complete", { state: location.state, replace: true }));
  }, []);

  const summaryFor = (phone?: string) =>
    buildSessionSummary(
      { ...location.state, customerPhone: phone },
      { studioName: theme.studioName || FALLBACK_STUDIO_NAME, softcopyCharge: pricing?.session?.softcopyCharge ?? 25000, services: pricing?.services },
    );
  const customerName = useMemo(() => summaryFor().customerName, [location.state]);

  const goToReceipt = () => navigate("/complete", { state: location.state, replace: true });

  const press = (key: string) => {
    setError(null);
    if (key === "back") setDigits((d) => d.slice(0, -1));
    else if (key === "clear") setDigits("");
    else setDigits((d) => (d.length < 14 ? d + key : d));
  };

  const handleSend = async () => {
    if (!validPhone(digits)) {
      setError("Nomor WhatsApp belum benar. Contoh: 0812 3456 7890");
      return;
    }
    setSending(true);
    setError(null);
    try {
      const summary = summaryFor(digits);
      // Receipt + Drive folder first: the message needs the link.
      await finishSession(summary);
      setCommitted(true);
      const res = await fetch("http://localhost:5000/api/softcopy/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: summary.sessionId, phone: digits }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Softcopy belum bisa dikirim.");
      sessionStorage.setItem(SOFTCOPY_SEND_KEY, JSON.stringify({ status: data.status, method: data.method, phoneMasked: data.phoneMasked || maskPhone(digits) }));
      if (data.waUrl) {
        const opened = window.open(data.waUrl, "_blank");
        // The desktop app opens it in the browser and returns no window; a normal browser may block it.
        if (!opened && !inDesktopKiosk()) {
          setManualLink(data.waUrl);
          return;
        }
      }
      goToReceipt();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Softcopy belum bisa dikirim. Minta bantuan staf.");
    } finally {
      setSending(false);
    }
  };

  if (!flow) {
    return (
      <div className="kiosk-screen min-h-screen bg-gray-100 flex items-center justify-center">
        <Loader2 size={48} className="animate-spin" />
      </div>
    );
  }

  const canSkip = flow.askPhone === "optional";

  return (
    <div className="kiosk-screen min-h-screen bg-gray-100">
      <Navigation currentStep={5} totalSteps={5} />

      <div className="flex items-center justify-center min-h-screen p-12 pt-36 pb-20">
        <div className="max-w-3xl w-full">
          <div className="text-center mb-10">
            {illustrated ? (
              <WosetArtwork scene="ready" className="mx-auto mb-4 h-[120px] w-[200px]" />
            ) : (
              <div data-kiosk-ui="icon" className="w-24 h-24 bg-black rounded-full flex items-center justify-center mx-auto mb-6 border-4 border-black">
                <MessageCircle size={48} className="text-white" strokeWidth={2} />
              </div>
            )}
            <h1 className="text-6xl font-bold mb-4">Kirim Softcopy</h1>
            <p data-kiosk-ui="text" className="text-2xl text-gray-600 leading-relaxed">
              {customerName ? <>Hai <span className="font-bold text-black">{customerName}</span>, </> : null}
              masukkan nomor WhatsApp kamu. Link Google Drive semua foto sesi ini akan dikirim ke nomor tersebut.
            </p>
          </div>

          <div data-kiosk-ui="surface" className="woset-panel bg-white border-4 border-black rounded-2xl p-8 mb-8 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
            <label htmlFor="softcopy-phone" className="block text-xl font-bold mb-3">Nomor WhatsApp</label>
            <div data-kiosk-ui="field" className={`woset-field flex items-center border-4 rounded-xl overflow-hidden mb-6 ${error ? "border-red-500" : "border-black"}`}>
              <input
                id="softcopy-phone"
                inputMode="numeric"
                autoComplete="off"
                value={groupDigits(digits)}
                onChange={(e) => {
                  setError(null);
                  setDigits(e.target.value.replace(/\D/g, "").slice(0, 14));
                }}
                onKeyDown={(e) => e.key === "Enter" && !sending && void handleSend()}
                placeholder="0812 3456 7890"
                className="flex-1 px-6 py-5 text-4xl font-bold tracking-wider outline-none bg-white placeholder:text-gray-300 tabular-nums"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              {KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  data-kiosk-ui="control"
                  disabled={sending}
                  onClick={() => press(key)}
                  aria-label={key === "back" ? "Hapus satu angka" : key === "clear" ? "Hapus semua" : key}
                  className="woset-plain-button h-20 text-3xl font-bold border-4 border-black rounded-xl bg-white hover:bg-black hover:text-white transition-colors flex items-center justify-center disabled:opacity-40"
                >
                  {key === "back" ? <Delete size={30} /> : key === "clear" ? <span className="text-xl">Hapus</span> : key}
                </button>
              ))}
            </div>

            {error && <p role="alert" className="text-red-600 text-xl font-bold mt-5">{error}</p>}
            {manualLink && (
              <a
                data-kiosk-ui="control"
                href={manualLink}
                target="_blank"
                rel="noreferrer"
                onClick={() => setTimeout(goToReceipt, 300)}
                className="mt-5 flex items-center justify-center gap-2 text-2xl font-bold border-4 border-black rounded-xl bg-green-300 px-6 py-4"
              >
                Buka WhatsApp <ExternalLink size={22} />
              </a>
            )}
            <p className="text-base text-gray-500 mt-5">
              Nomor hanya dipakai untuk mengirim softcopy foto dari studio ini.
            </p>
          </div>

          <div className="flex gap-6">
            {/* Once the receipt printed and the session was saved, the earlier choices are final. */}
            {!committed && (
              <button
                data-kiosk-ui="control"
                disabled={sending}
                onClick={() => navigate(-1)}
                className="woset-plain-button flex-1 text-2xl font-bold border-4 border-black px-8 py-5 bg-white hover:bg-black hover:text-white transition-colors rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] disabled:opacity-40"
              >
                Kembali
              </button>
            )}
            {(canSkip || committed) && (
              <button
                data-kiosk-ui="control"
                disabled={sending}
                onClick={goToReceipt}
                className="woset-plain-button flex-1 text-2xl font-bold border-4 border-black px-8 py-5 bg-white hover:bg-black hover:text-white transition-colors rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] disabled:opacity-40"
              >
                {committed ? "Lanjut ke struk" : "Lewati"}
              </button>
            )}
            <BrutalistButton onClick={() => void handleSend()} disabled={sending || !digits} className="flex-2 min-w-[280px]" size="md">
              {sending ? (
                <><Loader2 size={24} className="inline mr-2 animate-spin" />Menyiapkan...</>
              ) : (
                <>Kirim Softcopy<ChevronRight size={24} strokeWidth={3} className="inline ml-1" /></>
              )}
            </BrutalistButton>
          </div>
        </div>
      </div>
    </div>
  );
}
