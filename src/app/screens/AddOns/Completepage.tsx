import { isIllustratedPack } from "../../../utils/illustratedTheme";
import { WosetArtwork } from "../../components/WosetArtwork";
import { apiFetch as fetch } from "../../../utils/api";
import { useState, useRef, useEffect, useMemo } from "react";
import { QRCodeSVG } from "qrcode.react";
import { clearSessionData, SOFTCOPY_SEND_KEY } from "../../../utils/sessionTracker";
import { buildSessionSummary, cachedDriveResult, finishSession, LAYOUT_LABELS, type DriveResult } from "../../../utils/sessionFinish";
import { useLocation, useNavigate } from "react-router";
import { Navigation } from "../../components/Navigation";
import { SessionBillCard } from "../../components/SessionBillCard";
import {
  MapPin,
  ArrowRight,
  Instagram,
  Users,
  Printer,
  Gift,
  Scissors,
  LayoutTemplate,
  Key,
  ShoppingBag,
  QrCode,
  ExternalLink,
  Loader2,
} from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { useKioskTheme } from "../../../context/KioskThemeContext";
import { usePricing } from "../../../context/PricingContext";
import type { ServicePricing } from "../../../types/pricing";
import { inDesktopKiosk } from "../../../utils/desktopApp.js";
import { FALLBACK_STUDIO_NAME } from "../../../utils/studioIdentity";

export function CompletePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();

  const receiptRef = useRef<HTMLDivElement>(null);
  let studioName = FALLBACK_STUDIO_NAME;
  let theme: any = null;
  try {
    const ctx = useKioskTheme();
    theme = ctx.theme;
    if (theme.studioName) studioName = theme.studioName;
  } catch {}

  let softcopyCharge = 25000;
  let services: ServicePricing[] | undefined;
  try {
    const { pricing } = usePricing();
    services = pricing?.services;
    if (pricing?.session?.softcopyCharge != null) {
      softcopyCharge = pricing.session.softcopyCharge;
    }
  } catch {}

  // ── Data dari state (shared with the Kirim Softcopy step: utils/sessionFinish.ts) ──
  const summary = useMemo(
    () => buildSessionSummary(location.state, { studioName, softcopyCharge, services }),
    [location.state, studioName, softcopyCharge, services],
  );
  const {
    sessionId, makeStory, instagramUsernames, peopleCount, addonsOnly, joinedBonus, coupleMode, totalPrint,
    templates, a4Count, miscAddons, softcopyPriceLabel, customerName, regularPrint, bonusPrint,
    serviceName, pasfoto, booking,
  } = summary;

  // Set by the Kirim Softcopy step: where the link went (or will go).
  const softcopySend = useMemo<{ status: string; method: string; phoneMasked: string } | null>(() => {
    try {
      const raw = sessionStorage.getItem(SOFTCOPY_SEND_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);
  const softcopySendLabel = softcopySend
    ? ({ sent: "✅ Terkirim", opened: "✅ Dibuka di WhatsApp", queued: "⏳ Dikirim otomatis saat online", waiting_staff: "⏳ Dikirim oleh staf" } as Record<string, string>)[softcopySend.status] || "-"
    : "";

  const [driveData, setDriveData] = useState<DriveResult | null>(() => cachedDriveResult());
  const [driveLoading, setDriveLoading] = useState(true);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    isUploading: boolean;
    total: number;
    uploaded: number;
    percent: number;
    currentFile: string;
    error?: string;
  } | null>(null);

  useEffect(() => {
    const checkInterval = setInterval(() => {
      fetch("http://localhost:5000/api/gdrive-upload-status")
        .then((r) => r.json())
        .then((data) => {
          if (data && data.total > 0 && data.sessionId === sessionId) {
            setUploadProgress(data);
          }
        })
        .catch(() => {});
    }, 2000);

    return () => clearInterval(checkInterval);
  }, []);

  // Receipt (once) and Drive upload; already done when the Kirim Softcopy step ran.
  const autoUploadDrive = async () => {
    try {
      setDriveLoading(true);
      setCompletionError(null);
      const { drive, receiptError } = await finishSession(summary);
      setDriveData(drive);
      if (receiptError) setReceiptError(receiptError);
    } catch (err) {
      console.error("Gagal auto upload Google Drive:", err);
      setCompletionError(err instanceof Error ? err.message : "Sesi gagal disimpan. Hubungi staf.");
    } finally {
      setDriveLoading(false);
    }
  };

  const uploadStarted = useRef(false);

  useEffect(() => {
    if (uploadStarted.current) return;
    uploadStarted.current = true;
    void autoUploadDrive();
  }, []);

  const layoutLabels = LAYOUT_LABELS;

  // ── Reusable receipt components ──────────────────────────────

  const Divider = () => (
    <div className="relative my-3">
      <div data-kiosk-ui="divider" className="border-t-4 border-dashed border-gray-300" />
      <div data-kiosk-ui="surface" className="absolute -left-9 -top-3 w-6 h-6 bg-gray-100 border-4 border-black rounded-full" />
      <div data-kiosk-ui="surface" className="absolute -right-9 -top-3 w-6 h-6 bg-gray-100 border-4 border-black rounded-full" />
    </div>
  );

  const SectionHeader = ({
    icon,
    label,
  }: {
    icon: React.ReactNode;
    label: string;
  }) => (
    <div className="flex items-center gap-2 mb-2">
      {icon}
      <p className="text-base font-black uppercase tracking-widest text-gray-400">
        {label}
      </p>
    </div>
  );

  const Row = ({
    label,
    value,
    sub,
    highlight = false,
  }: {
    label: string;
    value: string;
    sub?: string;
    highlight?: boolean;
  }) => (
    <div
      className={`flex items-start justify-between py-2
      ${highlight ? "bg-black text-white -mx-8 px-8" : ""}`}
    >
      <div>
        <p
          className={`text-xl font-bold ${highlight ? "text-white" : "text-gray-700"}`}
        >
          {label}
        </p>
        {sub && <p className="text-base text-gray-400 font-medium">{sub}</p>}
      </div>
      <p
        className={`text-xl font-black tabular-nums ${highlight ? "text-yellow-300" : ""}`}
      >
        {value}
      </p>
    </div>
  );

  return (
    <div className="kiosk-screen min-h-screen bg-gray-100">
      <Navigation currentStep={5} totalSteps={5} />

      <div className="flex items-center justify-center min-h-screen p-12 pt-36 pb-20">
        <div className="max-w-6xl w-full">
          {/* ── JUDUL & SUBJUDUL HALAMAN ── */}
          <div className="text-center mb-8">
            {isIllustratedPack(theme?.assetPack) && <WosetArtwork scene="ready" className="mx-auto mb-3 h-[140px] w-[220px]" />}
            <h1 className="text-4xl sm:text-5xl font-black mb-2 text-black tracking-tight">
              Sesi Selesai! 🎉
            </h1>
            <p className="text-lg text-gray-600 font-medium max-w-xl mx-auto">
              {booking
                ? "Scan QR Code untuk mengunduh softcopy fotomu."
                : addonsOnly
                ? "Tunjukkan struk ke kasir untuk transaksi."
                : "Scan QR Code untuk mengunduh softcopy foto, dan tunjukkan struk ke kasir untuk transaksi."}
            </p>
          </div>

          {/* Tagihan dari web booking: baru ada setelah sesinya tersimpan. */}
          {!driveLoading && !completionError && <SessionBillCard sessionId={sessionId} customerName={customerName} />}

          {/* ── DUA KOLOM SEIMBANG: SOFTCOPY & STRUK KASIR ── */}
          <div className={addonsOnly ? "mx-auto max-w-xl mb-12" : "grid grid-cols-1 lg:grid-cols-2 gap-8 items-start mb-12"}>
            {/* ── KOLOM 1: SOFTCOPY QR CODE (BACKGROUND PUTIH & BALANCED HEIGHT) ── */}
            {/* Sesi hanya add-on (shortcut di Home) tidak menawarkan softcopy. */}
            {!addonsOnly && (
            <div data-kiosk-ui="media" className="bg-white border-4 border-black rounded-3xl p-8 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] text-center relative overflow-hidden flex flex-col items-center">
              {/* Header Card */}
              <div>
                <div data-kiosk-ui="surface" className="inline-flex items-center bg-black text-white px-5 py-2 rounded-full font-black text-sm tracking-wider uppercase mb-3 shadow-[2px_2px_0px_0px_rgba(0,0,0,0.15)]">
                  <span>Softcopy Foto Kamu</span>
                </div>
                <h2 className="text-3xl font-black mb-2 text-black leading-tight">
                  Scan & Download Foto!
                </h2>
                <p className="text-sm text-gray-600 font-semibold max-w-sm mx-auto mb-4">
                  {softcopySend
                    ? `Link softcopy ${softcopySend.status === "sent" || softcopySend.status === "opened" ? "sudah dikirim" : "akan dikirim"} ke WhatsApp ${softcopySend.phoneMasked}. Atau scan QR Code di bawah:`
                    : "Arahkan kamera HP ke QR Code di bawah untuk mengunduh semua foto mentah & hasil cetak:"}
                </p>
              </div>

              {/* Center Content (QR Code & Actions) */}
              <div className="w-full flex flex-col items-center">
                {driveLoading ? (
                  <div data-kiosk-ui="surface" className="bg-gray-50 border-4 border-black rounded-2xl p-8 flex flex-col items-center justify-center gap-4 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] w-full">
                    <Loader2 size={44} className="animate-spin text-black" />
                    <p className="text-base font-bold text-gray-800">Menyiapkan link Google Drive kamu...</p>
                  </div>
                ) : driveData?.webViewLink ? (
                  <div className="flex flex-col items-center gap-4 w-full">
                    {/* QR Code Container */}
                    <div data-kiosk-ui="media" className="bg-white p-4 border-4 border-black rounded-3xl shadow-[5px_5px_0px_0px_rgba(0,0,0,1)] inline-block">
                      <QRCodeSVG
                        value={driveData.webViewLink}
                        size={230}
                        level="M"
                        includeMargin={false}
                      />
                    </div>

                    <div className="space-y-1">
                      <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
                        Folder Google Drive:
                      </p>
                      <p data-kiosk-ui="badge" className="text-sm font-black bg-gray-50 px-4 py-1.5 rounded-xl border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] inline-block">
                        {driveData.folderName}
                      </p>
                    </div>

                    {/* The desktop app opens no outside links on the kiosk screen; the QR code above is the way in. */}
                    {!inDesktopKiosk() && <a data-kiosk-ui="control"
                      href={driveData.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-sm font-black text-black bg-yellow-300 hover:bg-black hover:text-white px-5 py-2.5 rounded-xl border-3 border-black transition-colors shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] cursor-pointer"
                    >
                      <span>Buka Link Folder Drive</span>
                      <ExternalLink size={16} />
                    </a>}
                  </div>
                ) : (
                  <div data-kiosk-ui="surface" className="p-4 bg-gray-50 border-4 border-black rounded-2xl text-black text-sm font-bold shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] w-full">
                    Link Google Drive sedang disiapkan server. Kasir dapat membantu memeriksa softcopy foto Anda.
                  </div>
                )}
              </div>

              {/* Bottom Footer (Upload Progress) */}
              <div data-kiosk-ui="divider" className="w-full mt-4 pt-3 border-t-2 border-dashed border-gray-200">
                {uploadProgress && uploadProgress.total > 0 ? (
                  <div data-kiosk-ui="surface" className="w-full bg-gray-50 p-3 border-2 border-black rounded-xl shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] text-left">
                    <div className="flex justify-between items-center mb-1 text-xs font-bold">
                      <span className="flex items-center gap-1.5">
                        {uploadProgress.isUploading ? (
                          <>
                            <Loader2 size={13} className="animate-spin text-black" />
                            <span>Mengunggah foto ke Drive...</span>
                          </>
                        ) : (
                          <span className="font-black">{uploadProgress.error ? "Belum selesai - foto tersimpan lokal" : "Selesai Diunggah"}</span>
                        )}
                      </span>
                      <span className="font-black text-black text-xs">
                        {uploadProgress.uploaded} / {uploadProgress.total} ({uploadProgress.percent}%)
                      </span>
                    </div>
                    <div className="w-full bg-gray-200 h-2.5 rounded-full overflow-hidden border border-black">
                      <div
                        className={`h-full transition-all duration-300 ${uploadProgress.isUploading ? "bg-yellow-400" : "bg-green-500"}`}
                        style={{ width: `${Math.max(uploadProgress.percent, 5)}%` }}
                      />
                    </div>
                    {uploadProgress.isUploading && uploadProgress.currentFile && (
                      <p className="text-[10px] text-gray-500 mt-1 truncate font-medium">
                        File: {uploadProgress.currentFile}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 font-medium">
                    Semua foto sesi ini tersimpan aman di cloud.
                  </p>
                )}
              </div>
            </div>
            )}

            {/* ── KOLOM 2: STRUK KASIR (BALANCED HEIGHT) ── */}
            <div
              ref={receiptRef}
              className="bg-white border-4 border-black rounded-3xl shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] overflow-hidden"
            >
            {/* Header */}
            <div className="bg-black text-white px-8 py-6 text-center">
              <p className="text-3xl font-black tracking-widest uppercase">
                {studioName}
              </p>
              <p className="text-base text-gray-400 mt-1 tracking-[0.3em] uppercase">
                Session Summary
              </p>
            </div>

            {/* Top zigzag */}
            <div
              className="h-4"
              style={{
                background:
                  "radial-gradient(circle at 10px 0, #f3f4f6 10px, white 10px)",
                backgroundSize: "20px 100%",
              }}
            />

            <div className="px-8 py-2 space-y-1">
              {/* ── SESI ── */}
              <SectionHeader
                icon={
                  <Users
                    size={16}
                    strokeWidth={2.5}
                    className="text-gray-400"
                  />
                }
                label="Sesi"
              />
              {serviceName && <Row label="Layanan" value={serviceName} />}
              {pasfoto?.prints.map((p) => <Row key={p.label} label={`Pas foto ${p.label}`} value={`${p.count} foto`} />)}
              {pasfoto && pasfoto.sheets > 0 && <Row label="Kertas 4R" value={`${pasfoto.sheets} lembar`} />}
              {pasfoto && pasfoto.extraSheets > 0 && (
                <Row label={`Tambahan ${pasfoto.extraSheets} lembar`} value={`+Rp ${pasfoto.extraTotal.toLocaleString("id-ID")}`} />
              )}
              {pasfoto ? null : addonsOnly ? (
                <Row label="Jenis" value="Hanya Add-on" />
              ) : (
              <Row
                label={coupleMode ? "Couple Mode" : "Regular"}
                value={coupleMode ? "1 pasang" : `${peopleCount} orang`}
              />
              )}

              {/* Sesi hanya add-on (shortcut di Home): tidak ada print reguler. */}
              {!addonsOnly && !pasfoto && (<>
              <Divider />

              {/* ── PRINT ── */}
              <SectionHeader
                icon={
                  <Printer
                    size={16}
                    strokeWidth={2.5}
                    className="text-gray-400"
                  />
                }
                label="Print"
              />
              <Row
                label={
                  coupleMode
                    ? `Print reguler (${peopleCount} orang)`
                    : "Print reguler"
                }
                value={`${regularPrint}x`}
              />
              {joinedBonus && (
                <Row
                  label="Bonus print 🎁"
                  value={`+${bonusPrint}x`}
                  sub="Dari program bonus"
                />
              )}
              <div className="pt-1">
                <Row
                  label="Total print"
                  value={`${totalPrint} lembar`}
                  highlight
                />
              </div>
              </>)}

              {a4Count > 0 && (
                <>
                  <Divider /> {/* ← tambah ini */}
                  <SectionHeader
                    icon={
                      <Printer
                        size={16}
                        strokeWidth={2.5}
                        className="text-gray-400"
                      />
                    }
                    label="Cetak A4"
                  />
                  <Row label="Cetak Foto A4" value={`${a4Count} lembar`} />
                </>
              )}

              {miscAddons.length > 0 && (
                <>
                  <Divider />
                  <SectionHeader
                    icon={
                      <ShoppingBag
                        size={16}
                        strokeWidth={2.5}
                        className="text-gray-400"
                      />
                    }
                    label="Addon Lainnya"
                  />
                  {miscAddons.map((addon, i) => (
                    <div key={i} className="mb-2">
                      <Row label={addon.name} value={`${addon.qty}x`} />
                      {addon.photoThumb && (
                        <div className="mt-1 flex justify-start pl-2">
                          <img
                            src={addon.photoThumb}
                            alt="Frame Content"
                            className="w-16 h-24 object-cover border-4 border-black rounded-lg shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}

              {/* Sesi hanya add-on: tanpa bonus dan tanpa Story/softcopy. */}
              {pasfoto && (<>
              <Divider />
              <Row label="Softcopy" value="Termasuk paket" />
              {customerName && <Row label="Nama Customer" value={customerName} />}
              {softcopySend && <Row label="Softcopy ke WhatsApp" value={softcopySend.phoneMasked} sub={softcopySendLabel} />}
              </>)}
              {!addonsOnly && !pasfoto && (<>
              <Divider />

              {/* ── BONUS ── */}
              <SectionHeader
                icon={
                  <Gift size={16} strokeWidth={2.5} className="text-gray-400" />
                }
                label="Bonus"
              />
              <Row
                label="Program bonus"
                value={joinedBonus ? "✅ Ikut" : "❌ Tidak"}
              />

              <Divider />

              {/* ── ADD-ONS ── */}
              <SectionHeader
                icon={
                  <Instagram
                    size={16}
                    strokeWidth={2.5}
                    className="text-gray-400"
                  />
                }
                label="Add-ons"
              />
              <Row
                label="Instagram Story"
                value={makeStory ? "✅ Ya (Gratis)" : `❌ Bayar (${softcopyPriceLabel})`}
              />
              {customerName && (
                <Row
                  label="Nama Customer"
                  value={customerName}
                />
              )}
              {softcopySend && (
                <Row
                  label="Softcopy ke WhatsApp"
                  value={softcopySend.phoneMasked}
                  sub={softcopySendLabel}
                />
              )}
              {makeStory && instagramUsernames.length > 0 && (
                <div className="mt-2 space-y-2 mb-2">
                  {instagramUsernames.map((username, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 bg-gray-50 border-2 border-black rounded-xl px-4 py-2"
                    >
                      <div className="w-8 h-8 bg-black text-white rounded-full flex items-center justify-center text-base font-bold shrink-0">
                        {i + 1}
                      </div>
                      <p className="text-lg font-medium">
                        <span className="text-gray-400">@</span>
                        {username}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              </>)}
              {!addonsOnly && !pasfoto && (<>
              <Divider />

              {/* ── TEMPLATE ── */}
              <SectionHeader
                icon={
                  <LayoutTemplate
                    size={16}
                    strokeWidth={2.5}
                    className="text-gray-400"
                  />
                }
                label="Template"
              />
              {templates.length > 0 ? (
                templates.map((tpl, i) => (
                  <Row
                    key={i}
                    label={`Template ${i + 1}`}
                    value={layoutLabels[tpl.layout] ?? tpl.layout}
                  />
                ))
              ) : (
                <Row label="Template" value="-" />
              )}
              </>)}
            </div>

            {/* Bottom zigzag + scissors */}
            <div className="mt-4">
              <div
                className="h-4"
                style={{
                  background:
                    "radial-gradient(circle at 10px 100%, #f3f4f6 10px, white 10px)",
                  backgroundSize: "20px 100%",
                }}
              />
              <div className="flex items-center gap-2 px-8 py-3 border-t-4 border-dashed border-gray-300">
                <Scissors size={16} className="text-gray-400" />
                <p className="text-sm text-gray-400 font-bold tracking-widest uppercase">
                  Tunjukkan ke kasir
                </p>
              </div>
            </div>

            {/* Kasir CTA */}
            {theme?.freeEventMode ? (
              <div className="bg-emerald-600 text-white px-8 py-6 flex items-center gap-5">
                <div className="w-14 h-14 bg-white rounded-full border-4 border-black flex items-center justify-center shrink-0">
                  <span className="text-2xl">🎉</span>
                </div>
                <div className="flex-1">
                  <p className="text-2xl font-bold">
                    Sesi Foto Selesai (Free Event / Rental)
                  </p>
                  <p className="text-base text-emerald-100 mt-1">
                    Sesi ini gratis untuk tamu undangan. Silakan ambil hasil cetak foto Anda!
                  </p>
                </div>
              </div>
            ) : (
              <div className="bg-black text-white px-8 py-6 flex items-center gap-5">
                <div className="w-14 h-14 bg-yellow-300 rounded-full border-4 border-white flex items-center justify-center shrink-0">
                  <MapPin size={28} strokeWidth={2.5} className="text-black" />
                </div>
                <div className="flex-1">
                  <p className="text-2xl font-bold">
                    {t("complete.cashier.title")}
                  </p>
                  <p className="text-lg text-gray-400">
                    {t("complete.cashier.description")}
                  </p>
                </div>
                <ArrowRight
                  size={32}
                  strokeWidth={2.5}
                  className="text-yellow-300 shrink-0"
                />
              </div>
            )}
          </div>
        </div>

        {(receiptError || completionError || uploadProgress?.error) && (
          <div data-kiosk-ui="surface" role="alert" className="border-2 border-black bg-white p-5 mb-6 text-center">
            {completionError || receiptError || uploadProgress?.error} Silakan hubungi staf sebelum melanjutkan.
            {completionError && <button disabled={driveLoading} onClick={autoUploadDrive} className="block mx-auto mt-3 underline">Coba simpan sesi lagi</button>}
          </div>
        )}
        {/* Back home */}
        <div className="flex justify-center">
            <button data-kiosk-ui="control"
              disabled={driveLoading || !!completionError}
              onClick={() => {
                clearSessionData();
                navigate("/");
              }}
              className="text-2xl font-bold border-4 border-black px-16 py-5 bg-white hover:bg-black hover:text-white transition-colors rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:shadow-none hover:translate-x-1 hover:translate-y-1"
            >
              {t("complete.actions.backHome")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
