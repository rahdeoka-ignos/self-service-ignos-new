import { useState, useRef } from "react";
import { notify } from "../../utils/notify";
import { Link } from "react-router";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  RefreshCw,
  Upload,
  Building2,
  FileText,
  MessageSquare,
  Image as ImageIcon,
  Stamp,
  ExternalLink,
  Lock,
  KeyRound,
  ShieldAlert,
} from "lucide-react";
import { AdminLayout } from "../components/AdminLayout";
import { AdminConfirmModal } from "../components/AdminConfirmModal";
import { useBranding } from "../../context/BrandingContext";
import { useSecurity } from "../../context/SecurityContext";
import { usePageTitle } from "../../hooks/usePageTitle";
import type { StudioBrandingConfig } from "../../types/branding";
import { FALLBACK_STUDIO_NAME } from "../../utils/studioIdentity";
import { normalizeReviewInvite, REVIEW_TEXT, REVIEW_TEXT_MAX } from "../../../backend/reviewInvite.js";

export function AdminBrandingPage() {
  usePageTitle("Identitas Studio & Branding");

  const {
    branding,
    setBranding,
    updateBrandingField,
    saveBranding,
    resetBranding,
    uploadLogo,
    saving,
  } = useBranding();
  const { isDefaultPin, changePin } = useSecurity();

  const [activeTab, setActiveTab] = useState<
    "profile" | "logo" | "receipt" | "whatsapp" | "watermark" | "security"
  >("profile");
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // PIN change state
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [pinSuccess, setPinSuccess] = useState("");
  const [pinChanging, setPinChanging] = useState(false);

  const lightLogoInputRef = useRef<HTMLInputElement>(null);
  const darkLogoInputRef = useRef<HTMLInputElement>(null);

  // Standard modal state conforming to GEMINI.md Rule 5
  const [modalConfig, setModalConfig] = useState<{
    isOpen: boolean;
    title: string;
    category?: string;
    description: string;
    confirmText?: string;
    cancelText?: string;
    isDangerous?: boolean;
    variant?: "danger" | "warning" | "info" | "success";
    singleButton?: boolean;
    onConfirm?: () => Promise<void> | void;
  }>({
    isOpen: false,
    title: "",
    description: "",
  });

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError("");
    setPinSuccess("");

    if (!currentPin.trim()) {
      setPinError("Masukkan PIN saat ini.");
      return;
    }

    if (!/^\d{4,8}$/.test(newPin.trim())) {
      setPinError("PIN baru harus berupa 4 hingga 8 digit angka.");
      return;
    }

    if (newPin.trim() !== confirmPin.trim()) {
      setPinError("Konfirmasi PIN baru tidak cocok.");
      return;
    }

    if (newPin.trim() === currentPin.trim()) {
      setPinError("PIN baru tidak boleh sama dengan PIN saat ini.");
      return;
    }

    setPinChanging(true);
    const result = await changePin(currentPin.trim(), newPin.trim());
    setPinChanging(false);

    if (result.success) {
      setPinSuccess(result.message);
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
      setTimeout(() => setPinSuccess(""), 4000);
    } else {
      setPinError(result.message);
    }
  };

  const handleSave = async () => {
    const ok = await saveBranding();
    if (ok) {
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
      notify.success("Identitas Studio Tersimpan");
    } else {
      notify.error("Gagal Menyimpan Identitas", "Terjadi kesalahan saat menyimpan identitas studio ke server. Periksa status backend port 5000.");
    }
  };

  const handleReset = () => {
    setModalConfig({
      isOpen: true,
      title: "Reset Identitas ke Bawaan?",
      category: "Konfirmasi Reset Identitas",
      description: "Seluruh nama studio, alamat, pengaturan struk kasir, dan template pesan WhatsApp akan dikembalikan ke setelan awal (kosong).",
      confirmText: "Reset Bawaan",
      cancelText: "Batal",
      isDangerous: true,
      variant: "warning",
      onConfirm: async () => {
        await resetBranding();
      },
    });
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: "light" | "dark") => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      notify.warning("Format File Tidak Didukung", "Harap pilih file gambar dengan format PNG, JPG, WEBP, atau SVG.");
      return;
    }

    try {
      setUploadingLogo(true);
      const res = await uploadLogo(file, type);
      if (!res.success) {
        notify.error("Gagal Upload Logo", res.error || "Terjadi kesalahan saat mengunggah file logo.");
      }
    } finally {
      setUploadingLogo(false);
      if (e.target) e.target.value = "";
    }
  };

  const updateReceiptField = <K extends keyof StudioBrandingConfig["receipt"]>(
    field: K,
    val: StudioBrandingConfig["receipt"][K],
  ) => {
    setBranding((prev) => ({
      ...prev,
      receipt: {
        ...prev.receipt,
        [field]: val,
      },
    }));
  };

  const invite = { ...normalizeReviewInvite(branding.reviewInvite), text: branding.reviewInvite?.text ?? "" };

  const updateWhatsappField = <K extends keyof StudioBrandingConfig["whatsapp"]>(
    field: K,
    val: StudioBrandingConfig["whatsapp"][K],
  ) => {
    setBranding((prev) => ({
      ...prev,
      whatsapp: {
        ...prev.whatsapp,
        [field]: val,
      },
    }));
  };

  const updateWatermarkField = <K extends keyof StudioBrandingConfig["watermark"]>(
    field: K,
    val: StudioBrandingConfig["watermark"][K],
  ) => {
    setBranding((prev) => ({
      ...prev,
      watermark: {
        ...prev.watermark,
        [field]: val,
      },
    }));
  };

  return (
    <AdminLayout>
      <div className="w-full px-5 pb-8 pt-3 lg:px-[34px] space-y-7">
        {/* ── 1. HEADER & CONTROL ACTIONS ── */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[var(--admin-border,#2a2d2f)]">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">
              BRANDING & WHITELABEL SAAS
            </p>
            <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] leading-[1.25] mt-1.5">
              Identitas Studio & Branding
            </h1>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.8] mt-1 max-w-2xl">
              Sesuaikan identitas nama studio, logo, format struk kasir, watermark kertas cetak, serta pesan WhatsApp softcopy secara mandiri.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40"
              title="Reset identitas ke setelan bawaan"
            >
              <RefreshCw size={13} />
              <span>Reset Bawaan</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer  disabled:opacity-50"
            >
              {saveSuccess ? (
                <>
                  <Check size={13} className="text-[var(--admin-accent-text,#c9d2e1)]" />
                  <span>Tersimpan!</span>
                </>
              ) : (
                <>
                  <Check size={13} />
                  <span>{saving ? "Menyimpan..." : "Simpan Identitas"}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* ── 2. 4 EXECUTIVE STATUS CARDS ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Nama Studio Aktif</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] truncate tracking-tight">
                {branding.studioName || FALLBACK_STUDIO_NAME}
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
                {branding.tagline || "Self-Service Photobooth Station"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Mode: Whitelabel Mandiri</span>
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Aset Logo Resmi</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-tight flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    branding.logoUrl ? "bg-[#c9d2e1]" : "bg-[#999]"
                  }`}
                />
                <span>{branding.logoUrl ? "Logo Terpasang" : "Teks Standar"}</span>
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                {branding.logoDarkUrl ? "Light & Dark Mode siap" : "Logo utama aktif"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Format: PNG Transparan</span>
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Struk Kasir Thermal</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-tight">
                {branding.receipt.headerTitle || branding.studioName}
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
                {branding.receipt.phoneContact || branding.phone}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Format: Struk 80mm</span>
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Watermark Cetak 4R</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-tight flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    branding.watermark.enabled ? "bg-[#c9d2e1]" : "bg-[#bbb]"
                  }`}
                />
                <span>{branding.watermark.enabled ? "Aktif di Kertas" : "Nonaktif"}</span>
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
                {branding.watermark.enabled ? `Posisi: ${branding.watermark.position}` : "Foto bersih tanpa cap"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Opasitas: {Math.round(branding.watermark.opacity * 100)}%</span>
            </div>
          </div>
        </div>

        {/* ── 3. TYPOGRAPHY-FIRST NAVIGATION TABS (Rule 2) ── */}
        <div className="flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-full bg-[var(--admin-control,#1e2022)] p-1">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "profile"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            Profil & Kontak
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("logo")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "logo"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            Aset Logo
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("receipt")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "receipt"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            Struk Kasir Thermal
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("whatsapp")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "whatsapp"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            Pesan WhatsApp
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("watermark")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "watermark"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            Watermark Cetak
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("security")}
            className={`rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === "security"
                ? " bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
                : " border-transparent font-medium text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
            }`}
          >
            <span>Keamanan & PIN</span>
            {isDefaultPin && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="PIN masih default (1234)" />
            )}
          </button>
        </div>

        {/* ── 4. TAB CONTENTS ── */}

        {/* TAB 1: PROFIL & KONTAK */}
        {activeTab === "profile" && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Profil Studio & Informasi Kontak
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                Informasi dasar studio yang disematkan pada seluruh nota, tautan media sosial, serta header bilik foto.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-[13px]">
              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Nama Studio / Event Organizer
                </label>
                <input
                  type="text"
                  value={branding.studioName}
                  onChange={(e) => updateBrandingField("studioName", e.target.value)}
                  placeholder="Contoh: LUMEN PHOTO LAB"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors"
                />
              </div>

              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Tagline / Slogan Studio
                </label>
                <input
                  type="text"
                  value={branding.tagline}
                  onChange={(e) => updateBrandingField("tagline", e.target.value)}
                  placeholder="Contoh: Self-Service Photobooth Station"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors"
                />
              </div>

              <div className="md:col-span-2">
                <p className="mb-3 p-3 rounded-lg border border-[var(--admin-border,#2a2d2f)] text-[12px] text-[var(--admin-muted,#92989d)] leading-relaxed">
                  Alamat, nomor WA, dan Instagram <strong className="text-[var(--admin-secondary,#c3c7ca)]">per cabang</strong> diatur di halaman{" "}
                  <Link to="/admin/branches" className="underline text-[var(--admin-secondary,#c3c7ca)]">Cabang</Link>. Nilai di sini dipakai bila kolom cabang dikosongkan.
                </p>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Alamat Fisik / Lokasi Bilik
                </label>
                <input
                  type="text"
                  value={branding.address}
                  onChange={(e) => updateBrandingField("address", e.target.value)}
                  placeholder="Contoh: Jl. Raya Abiansemal No. 12, Badung, Bali"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors"
                />
              </div>

              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Nomor WhatsApp CS / Kasir
                </label>
                <input
                  type="text"
                  value={branding.phone}
                  onChange={(e) => updateBrandingField("phone", e.target.value)}
                  placeholder="081234567890"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors font-mono"
                />
              </div>

              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Akun Instagram (@username)
                </label>
                <input
                  type="text"
                  value={branding.instagram}
                  onChange={(e) => updateBrandingField("instagram", e.target.value)}
                  placeholder="@namastudio"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors font-mono"
                />
              </div>

              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Akun TikTok (Opsional)
                </label>
                <input
                  type="text"
                  value={branding.tiktok}
                  onChange={(e) => updateBrandingField("tiktok", e.target.value)}
                  placeholder="@namastudio"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors font-mono"
                />
              </div>

              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Website Resmi / Linktree (Opsional)
                </label>
                <input
                  type="url"
                  value={branding.website}
                  onChange={(e) => updateBrandingField("website", e.target.value)}
                  placeholder="https://namastudio.com"
                  className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors font-mono"
                />
              </div>

              <div className="md:col-span-2">
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Link Ulasan Google Maps
                </label>
                <div className="flex gap-4 items-start">
                  <div className="flex-1 min-w-0">
                    <input
                      type="url"
                      value={branding.reviewUrl || ""}
                      onChange={(e) => updateBrandingField("reviewUrl", e.target.value)}
                      placeholder="https://maps.app.goo.gl/..."
                      className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors font-mono"
                    />
                    <p className="mt-1.5 text-[12px] text-[var(--admin-muted,#92989d)] leading-relaxed">
                      Buka studio Anda di Google Maps → <strong className="text-[var(--admin-secondary,#c3c7ca)]">Bagikan</strong> → Salin link, lalu tempel di sini.
                      Dipakai di layar bonus dan ajakan setelah sesi. Tiap cabang bisa punya link sendiri di halaman{" "}
                      <Link to="/admin/branches" className="underline text-[var(--admin-secondary,#c3c7ca)]">Cabang</Link>.
                      Kosongkan untuk menyembunyikannya.
                    </p>
                  </div>
                  {branding.reviewUrl?.trim() ? (
                    <div className="shrink-0 bg-white p-2 rounded-lg" title="Pratinjau QR">
                      <QRCodeSVG value={branding.reviewUrl.trim()} size={88} level="M" />
                    </div>
                  ) : null}
                </div>
                <div className="mt-4 space-y-2.5">
                  <p className="text-[12px] font-medium text-[var(--admin-secondary,#c3c7ca)]">Ajakan ulasan setelah sesi</p>
                  {([["screen", "QR di layar terakhir"], ["message", "Link di pesan WhatsApp softcopy"]] as const).map(([place, label]) => (
                    <label key={place} className="flex w-fit cursor-pointer items-center gap-2.5 text-[13px] text-[var(--admin-text,#f4f4f5)]">
                      <input type="checkbox" checked={invite[place]} onChange={(e) => updateBrandingField("reviewInvite", { ...invite, [place]: e.target.checked })} className="size-4 accent-[#c0d0e7]" />
                      {label}
                    </label>
                  ))}
                  {(invite.screen || invite.message) && (
                    <input
                      type="text"
                      aria-label="Kalimat ajakan ulasan"
                      value={invite.text}
                      maxLength={REVIEW_TEXT_MAX}
                      onChange={(e) => updateBrandingField("reviewInvite", { ...invite, text: e.target.value })}
                      placeholder={REVIEW_TEXT}
                      className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] transition-colors"
                    />
                  )}
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Google melarang meminta bintang 5 atau memberi hadiah untuk ulasan.</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: ASET LOGO & MEDIA */}
        {activeTab === "logo" && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Logo Resmi Studio
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                Unggah file gambar logo transparan untuk ditampilkan pada header bilik foto, sidebar admin, dan berkas cetak.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Logo Light Mode */}
              <div className="border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-[14px] text-[var(--admin-text,#f4f4f5)]">Logo Utama (Light Mode)</h3>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">Tampil di layar berlatar belakang terang</p>
                  </div>
                  {branding.logoUrl && (
                    <button
                      type="button"
                      onClick={() => updateBrandingField("logoUrl", "")}
                      className="text-[12px] text-[var(--admin-danger,#f18e9a)] hover:underline cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>

                <div className="aspect-[3/1] bg-[var(--admin-card,#1c1f20)] border border-dashed border-[var(--admin-border,#2a2d2f)] rounded-[8px] flex items-center justify-center p-4 overflow-hidden relative">
                  {branding.logoUrl ? (
                    <img
                      src={branding.logoUrl}
                      alt="Logo Utama"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[12px] text-[var(--admin-muted,#92989d)] font-medium">Belum ada logo terunggah</span>
                  )}
                </div>

                <input
                  type="file"
                  ref={lightLogoInputRef}
                  accept="image/*"
                  onChange={(e) => handleLogoUpload(e, "light")}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => lightLogoInputRef.current?.click()}
                  disabled={uploadingLogo}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 bg-[var(--admin-card,#1c1f20)] hover:bg-[var(--admin-raised,#292b2f)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer"
                >
                  <Upload size={13} />
                  <span>{uploadingLogo ? "Mengunggah..." : "Unggah Logo Utama (PNG)"}</span>
                </button>
              </div>

              {/* Logo Dark Mode */}
              <div className="border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-[14px] text-[var(--admin-text,#f4f4f5)]">Logo Alternatif (Dark Mode)</h3>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">Tampil saat tema kiosk gelap (Dark Studio/Noir)</p>
                  </div>
                  {branding.logoDarkUrl && (
                    <button
                      type="button"
                      onClick={() => updateBrandingField("logoDarkUrl", "")}
                      className="text-[12px] text-[var(--admin-danger,#f18e9a)] hover:underline cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>

                <div className="aspect-[3/1] bg-[#c0d0e7] border border-dashed border-[var(--admin-focus,#c0d0e7)] rounded-[8px] flex items-center justify-center p-4 overflow-hidden relative">
                  {branding.logoDarkUrl ? (
                    <img
                      src={branding.logoDarkUrl}
                      alt="Logo Dark Mode"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[12px] text-[var(--admin-muted,#92989d)] font-medium">Opsional (Gunakan jika tema gelap)</span>
                  )}
                </div>

                <input
                  type="file"
                  ref={darkLogoInputRef}
                  accept="image/*"
                  onChange={(e) => handleLogoUpload(e, "dark")}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => darkLogoInputRef.current?.click()}
                  disabled={uploadingLogo}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 bg-[var(--admin-card,#1c1f20)] hover:bg-[var(--admin-raised,#292b2f)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer"
                >
                  <Upload size={13} />
                  <span>{uploadingLogo ? "Mengunggah..." : "Unggah Logo Dark Mode"}</span>
                </button>
              </div>
            </div>

            <div className="p-4 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-[8px] text-[12px] text-[var(--admin-muted,#92989d)] leading-relaxed">
              💡 <strong>Tips Format:</strong> Disarankan menggunakan gambar format <strong>PNG transparan</strong> dengan rasio horizontal atau persegi resolusi minimal 512×512 px agar logo tampil tajam di layar sentuh bilik Kiosk.
            </div>
          </div>
        )}

        {/* TAB 3: STRUK KASIR THERMAL (80mm) */}
        {activeTab === "receipt" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Controls (7 cols) */}
            <div className="lg:col-span-7 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                  Pengaturan Struk Closing Kasir
                </h2>
                <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                  Atur teks header, kontak, dan footer nota yang tercetak di printer thermal kasir 80mm.
                </p>
              </div>

              <div className="space-y-4 text-[13px]">
                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Nama Studio di Struk (Header)
                  </label>
                  <input
                    type="text"
                    value={branding.receipt.headerTitle}
                    onChange={(e) => updateReceiptField("headerTitle", e.target.value)}
                    placeholder="NAMA STUDIO"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none font-medium bg-[var(--admin-canvas,#111114)]"
                  />
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Sub-Judul / Teks Nota
                  </label>
                  <input
                    type="text"
                    value={branding.receipt.headerSub}
                    onChange={(e) => updateReceiptField("headerSub", e.target.value)}
                    placeholder="REKAP CLOSING SHIFT"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                      Alamat Baris 1
                    </label>
                    <input
                      type="text"
                      value={branding.receipt.addressLine1}
                      onChange={(e) => updateReceiptField("addressLine1", e.target.value)}
                      placeholder="Jl. Raya Abiansemal No. 12"
                      className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)]"
                    />
                  </div>

                  <div>
                    <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                      Alamat Baris 2 (Kota / Daerah)
                    </label>
                    <input
                      type="text"
                      value={branding.receipt.addressLine2}
                      onChange={(e) => updateReceiptField("addressLine2", e.target.value)}
                      placeholder="Badung, Bali"
                      className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Kontak / WhatsApp di Struk
                  </label>
                  <input
                    type="text"
                    value={branding.receipt.phoneContact}
                    onChange={(e) => updateReceiptField("phoneContact", e.target.value)}
                    placeholder="WA: 0812-3456-7890"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none font-mono bg-[var(--admin-canvas,#111114)]"
                  />
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Pesan Terima Kasih (Footer Note)
                  </label>
                  <input
                    type="text"
                    value={branding.receipt.footerNote}
                    onChange={(e) => updateReceiptField("footerNote", e.target.value)}
                    placeholder="Terima kasih telah berfoto bersama kami!"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)]"
                  />
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Sosial Media Note
                  </label>
                  <input
                    type="text"
                    value={branding.receipt.socialNote}
                    onChange={(e) => updateReceiptField("socialNote", e.target.value)}
                    placeholder="Tag Instagram kami: @namastudio"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Live Thermal Receipt Simulation (5 cols) */}
            <div className="lg:col-span-5 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                  Simulasi Kertas Struk 80mm
                </h3>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                  Tampilan fisik hasil cetak printer thermal kasir
                </p>
              </div>

              {/* Thermal Paper Enclosure */}
              <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-[8px] p-6 font-mono text-[12px] text-[var(--admin-text,#f4f4f5)]  space-y-3 leading-relaxed">
                <div className="text-center space-y-0.5">
                  <p className="font-bold text-[14px] uppercase">{branding.receipt.headerTitle || branding.studioName}</p>
                  <p className="text-[12px] text-[var(--admin-secondary,#c3c7ca)]">{branding.receipt.headerSub}</p>
                  {branding.receipt.addressLine1 && <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{branding.receipt.addressLine1}</p>}
                  {branding.receipt.addressLine2 && <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{branding.receipt.addressLine2}</p>}
                  {branding.receipt.phoneContact && <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{branding.receipt.phoneContact}</p>}
                </div>

                <div className=" border-dashed border-[var(--admin-border-strong,#41474e)] my-2" />

                <div className="space-y-1 text-[12px]">
                  <div className="flex justify-between">
                    <span>Tanggal:</span>
                    <span>{new Date().toLocaleDateString("id-ID")}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Total Sesi:</span>
                    <span>12 sesi (24 orang)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Kertas 4R:</span>
                    <span>32 lembar</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Klaim Softcopy:</span>
                    <span>10x gratis / 2x bayar</span>
                  </div>
                </div>

                <div className=" border-dashed border-[var(--admin-border-strong,#41474e)] my-2" />

                <div className="flex justify-between font-bold text-[12px]">
                  <span>TOTAL OMSET:</span>
                  <span>Rp 750.000</span>
                </div>

                <div className=" border-dashed border-[var(--admin-border-strong,#41474e)] my-2" />

                <div className="text-center text-[12px] text-[var(--admin-secondary,#c3c7ca)] space-y-1 pt-1">
                  <p>{branding.receipt.footerNote}</p>
                  <p className="font-semibold">{branding.receipt.socialNote}</p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-2">Tanda Tangan Kasir:</p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] pt-4">( ................................... )</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: TEMPLATE PESAN WHATSAPP */}
        {activeTab === "whatsapp" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Controls (7 cols) */}
            <div className="lg:col-span-7 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                  Template Pesan Softcopy WhatsApp
                </h2>
                <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                  Atur susunan kalimat pengiriman tautan Google Drive yang dikirimkan kasir ke WhatsApp customer.
                </p>
              </div>

              <div className="space-y-4 text-[13px]">
                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Kalimat Sapaan Header
                  </label>
                  <input
                    type="text"
                    value={branding.whatsapp.headerGreeting}
                    onChange={(e) => updateWhatsappField("headerGreeting", e.target.value)}
                    placeholder="Halo Kakak {customerName}"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)]"
                  />
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1 font-mono">
                    Gunakan tag {"{customerName}"} untuk menyisipkan nama customer otomatis.
                  </p>
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Kalimat Pengantar Link Drive
                  </label>
                  <textarea
                    rows={2}
                    value={branding.whatsapp.introText}
                    onChange={(e) => updateWhatsappField("introText", e.target.value)}
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] resize-none"
                  />
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Tag Instagram Studio
                  </label>
                  <input
                    type="text"
                    value={branding.whatsapp.instagramTag}
                    onChange={(e) => updateWhatsappField("instagramTag", e.target.value)}
                    placeholder="@namastudio"
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none font-mono bg-[var(--admin-canvas,#111114)]"
                  />
                </div>

                <div>
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                    Disclaimer & Penutup (Masa Berlaku Link)
                  </label>
                  <textarea
                    rows={3}
                    value={branding.whatsapp.footerDisclaimer}
                    onChange={(e) => updateWhatsappField("footerDisclaimer", e.target.value)}
                    className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none bg-[var(--admin-canvas,#111114)] resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Live Simulation Balon WhatsApp (5 cols) */}
            <div className="lg:col-span-5 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                  Simulasi Tampilan Chat Customer
                </h3>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                  Pratinjau pesan di layar smartphone pelanggan
                </p>
              </div>

              <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-2.5 pb-2  border-[var(--admin-border,#2a2d2f)]">
                  <div className="w-7 h-7 rounded-full bg-[#c0d0e7] text-[#111b23] font-bold text-[12px] flex items-center justify-center shrink-0">
                    {branding.studioName.slice(0, 2).toUpperCase() || "IG"}
                  </div>
                  <div>
                    <p className="font-semibold text-[13px] text-[var(--admin-text,#f4f4f5)] leading-tight">
                      {branding.studioName || FALLBACK_STUDIO_NAME}
                    </p>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)]">WhatsApp Business</p>
                  </div>
                </div>

                <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl rounded-tl-none p-4  space-y-2 text-[12px] text-[var(--admin-text,#f4f4f5)] leading-relaxed">
                  <p className="font-medium">
                    {branding.whatsapp.headerGreeting.replace("{customerName}", "Sari")} Selamat Siang✨
                  </p>
                  <p>{branding.whatsapp.introText}</p>
                  <p className="text-[#0284c7] font-mono text-[12px] break-all underline">
                    https://drive.google.com/drive/folders/1aBcDeFg...
                  </p>
                  <p className="text-[12px] text-[var(--admin-secondary,#c3c7ca)]">
                    Jangan lupa tag kami yaa kak <strong>{branding.whatsapp.instagramTag}</strong>
                  </p>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] italic">
                    {branding.whatsapp.footerDisclaimer}
                  </p>
                  {invite.message && branding.reviewUrl?.trim() && (
                    <p className="text-[12px]">{invite.text || REVIEW_TEXT}<br /><span className="font-mono break-all text-[#0284c7] underline">{branding.reviewUrl.trim()}</span></p>
                  )}
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] text-right font-mono pt-1">
                    14:30 WIB · Dibaca
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: WATERMARK KERTAS CETAK */}
        {activeTab === "watermark" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Controls (7 cols) */}
            <div className="lg:col-span-7 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                  Watermark Margin Kertas Cetak 4R
                </h2>
                <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                  Sematkan tanda identitas studio atau nama pasangan pengantin di margin tepi foto cetak fisik secara otomatis.
                </p>
              </div>

              <div className="space-y-4 text-[13px]">
                {/* Toggle Enable */}
                <div className="flex items-center justify-between p-4 rounded-[8px] bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)]">
                  <div className="pr-4">
                    <strong className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] block">
                      Aktifkan Watermark di Kertas Foto
                    </strong>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 leading-[1.6]">
                      Menambahkan cap teks identitas studio pada setiap lembar foto 4R yang dicetak printer.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={branding.watermark.enabled}
                      onChange={(e) => updateWatermarkField("enabled", e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-[var(--admin-tab,#343638)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--admin-card,#1c1f20)] after:border-[var(--admin-border-interactive,#34373b)] after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#c0d0e7]"></div>
                  </label>
                </div>

                {branding.watermark.enabled && (
                  <>
                    <div>
                      <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                        Teks Watermark
                      </label>
                      <input
                        type="text"
                        value={branding.watermark.text}
                        onChange={(e) => updateWatermarkField("text", e.target.value)}
                        placeholder="Contoh: LUMEN PHOTOBOOTH atau #SARAHANDI2026"
                        className="w-full px-3 py-2 border border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg text-[13px] outline-none font-mono bg-[var(--admin-canvas,#111114)]"
                      />
                    </div>

                    <div>
                      <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-2 block text-[12px]">
                        Posisi Penempatan Watermark
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { id: "bottom-left", label: "Kiri Bawah" },
                          { id: "bottom-center", label: "Tengah Bawah" },
                          { id: "bottom-right", label: "Kanan Bawah" },
                        ].map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            onClick={() => updateWatermarkField("position", pos.id as any)}
                            className={`py-2 text-[12px] font-medium rounded-full border transition-colors cursor-pointer ${
                              branding.watermark.position === pos.id
                                ? "bg-[#c0d0e7] text-[#111b23] border-[var(--admin-focus,#c0d0e7)] font-semibold"
                                : "bg-[var(--admin-card,#1c1f20)] text-[var(--admin-secondary,#c3c7ca)] border-[var(--admin-border,#2a2d2f)] hover:bg-[var(--admin-raised,#292b2f)]"
                            }`}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between items-center mb-1.5">
                        <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] text-[12px]">
                          Opasitas Watermark
                        </label>
                        <span className="font-mono text-[12px] font-medium text-[var(--admin-text,#f4f4f5)]">
                          {Math.round(branding.watermark.opacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.1"
                        max="1"
                        step="0.05"
                        value={branding.watermark.opacity}
                        onChange={(e) => updateWatermarkField("opacity", parseFloat(e.target.value))}
                        className="w-full accent-[#171717] cursor-pointer"
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Live 4R Photo Preview (5 cols) */}
            <div className="lg:col-span-5 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                  Simulasi Hasil Cetak 4R
                </h3>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                  Posisi cap watermark pada margin foto
                </p>
              </div>

              {/* 4R Photo frame simulation */}
              <div className="aspect-[2/3] max-w-[260px] mx-auto bg-[#f0f0f0] text-[#171717] border-2 border-[#171717] rounded-[6px] shadow-sm p-3 flex flex-col justify-between relative overflow-hidden">
                <div className="grid grid-cols-2 gap-2 my-auto">
                  <div className="aspect-square bg-[#ddd] rounded-[4px] flex items-center justify-center text-[10px] text-[#888]">Slot 1</div>
                  <div className="aspect-square bg-[#ddd] rounded-[4px] flex items-center justify-center text-[10px] text-[#888]">Slot 2</div>
                  <div className="aspect-square bg-[#ddd] rounded-[4px] flex items-center justify-center text-[10px] text-[#888]">Slot 3</div>
                  <div className="aspect-square bg-[#ddd] rounded-[4px] flex items-center justify-center text-[10px] text-[#888]">Slot 4</div>
                </div>

                {branding.watermark.enabled && (
                  <div
                    className={`pt-2 text-[9px] font-mono tracking-wider uppercase ${
                      branding.watermark.position === "bottom-left"
                        ? "text-left"
                        : branding.watermark.position === "bottom-center"
                          ? "text-center"
                          : "text-right"
                    }`}
                    style={{ opacity: branding.watermark.opacity }}
                  >
                    <span>{branding.watermark.text || branding.studioName}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: KEAMANAN & PIN ADMIN */}
        {activeTab === "security" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Form Ganti PIN (7 Cols) */}
            <div className="lg:col-span-7 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                  Pengaturan PIN Keamanan Admin
                </h2>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1">
                  PIN ini digunakan staf untuk mengakses Portal Admin dari bilik Kiosk, melindungi omset dan pengaturan studio dari customer.
                </p>
              </div>

              {isDefaultPin && (
                <div className="p-4 rounded-2xl bg-[var(--admin-alert,#3b2d3c)] border border-amber-200 text-[var(--admin-pending,#d7b8d6)] text-xs flex items-start gap-3">
                  <ShieldAlert size={17} className="text-[var(--admin-pending,#d7b8d6)] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <strong className="font-semibold block text-[var(--admin-pending,#d7b8d6)]">
                      PIN Saat Ini Masih Default (1234)
                    </strong>
                    <span className="text-[var(--admin-pending,#d7b8d6)] leading-relaxed block">
                      Demi keamanan keuangan dan privasi studio, sangat disarankan untuk segera mengganti PIN default ini dengan kode rahasia staf Anda.
                    </span>
                  </div>
                </div>
              )}

              <form onSubmit={handlePinSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-semibold text-[var(--admin-text,#f4f4f5)] uppercase tracking-wider">
                    PIN Saat Ini *
                  </label>
                  <input
                    type="password"
                    maxLength={8}
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="Masukkan PIN saat ini (default: 1234)"
                    className="w-full px-3.5 py-2.5 bg-[var(--admin-canvas,#111114)] border border-[var(--admin-border,#2a2d2f)] rounded-[8px] font-mono text-sm text-[var(--admin-text,#f4f4f5)] placeholder:text-[var(--admin-muted,#92989d)] focus:bg-[var(--admin-canvas,#111114)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-focus,#c0d0e7)] transition-all"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold text-[var(--admin-text,#f4f4f5)] uppercase tracking-wider">
                      PIN Baru (4-8 Digit) *
                    </label>
                    <input
                      type="password"
                      maxLength={8}
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                      placeholder="Contoh: 5821"
                      className="w-full px-3.5 py-2.5 bg-[var(--admin-canvas,#111114)] border border-[var(--admin-border,#2a2d2f)] rounded-[8px] font-mono text-sm text-[var(--admin-text,#f4f4f5)] placeholder:text-[var(--admin-muted,#92989d)] focus:bg-[var(--admin-canvas,#111114)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-focus,#c0d0e7)] transition-all"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold text-[var(--admin-text,#f4f4f5)] uppercase tracking-wider">
                      Konfirmasi PIN Baru *
                    </label>
                    <input
                      type="password"
                      maxLength={8}
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                      placeholder="Ketik ulang PIN baru"
                      className="w-full px-3.5 py-2.5 bg-[var(--admin-canvas,#111114)] border border-[var(--admin-border,#2a2d2f)] rounded-[8px] font-mono text-sm text-[var(--admin-text,#f4f4f5)] placeholder:text-[var(--admin-muted,#92989d)] focus:bg-[var(--admin-canvas,#111114)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-focus,#c0d0e7)] transition-all"
                    />
                  </div>
                </div>

                {pinError && (
                  <div className="p-3 rounded-[8px] bg-[var(--admin-alert,#3b2d3c)] border border-rose-200 text-[var(--admin-danger,#f18e9a)] text-xs font-medium">
                    {pinError}
                  </div>
                )}

                {pinSuccess && (
                  <div className="p-3 rounded-[8px] bg-[var(--admin-raised,#292b2f)] border border-emerald-200 text-[var(--admin-accent-text,#c0d0e7)] text-xs font-medium flex items-center gap-2">
                    <Check size={15} className="text-[var(--admin-accent-text,#c0d0e7)] shrink-0" />
                    <span>{pinSuccess}</span>
                  </div>
                )}

                {/* Horizontal Action Row (Rule 6) */}
                <div className="pt-3  border-[var(--admin-border,#2a2d2f)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="text-xs text-[var(--admin-muted,#92989d)]">
                    Hanya karakter angka yang diperbolehkan (4 - 8 digit).
                  </span>
                  <button
                    type="submit"
                    disabled={pinChanging || !currentPin || !newPin || !confirmPin}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#c0d0e7] hover:bg-[#d2def0] text-[#111b23] text-xs font-bold rounded-[8px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                  >
                    <KeyRound size={14} />
                    <span>{pinChanging ? "Menyimpan..." : "Perbarui PIN Keamanan"}</span>
                  </button>
                </div>
              </form>
            </div>

            {/* Panduan & Status Keamanan (5 Cols) */}
            <div className="lg:col-span-5 space-y-6">
              <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-5">
                <div className="pb-3  border-[var(--admin-border,#2a2d2f)]">
                  <h3 className="text-sm font-bold text-[var(--admin-text,#f4f4f5)] uppercase tracking-wider">
                    Status Proteksi Kiosk
                  </h3>
                </div>

                <div className="space-y-3 text-xs text-[var(--admin-secondary,#c3c7ca)]">
                  <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)]">
                    <span className="text-[var(--admin-muted,#92989d)]">Status PIN:</span>
                    <span className="font-semibold text-[var(--admin-text,#f4f4f5)]">
                      {isDefaultPin ? "Default (1234)" : "Kustom (Telah Diubah)"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)]">
                    <span className="text-[var(--admin-muted,#92989d)]">Anti Brute-Force:</span>
                    <span className="font-semibold text-[var(--admin-accent-text,#c0d0e7)]">
                      Aktif (Maks 5x Coba)
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)]">
                    <span className="text-[var(--admin-muted,#92989d)]">Auto-Lock Sesi:</span>
                    <span className="font-semibold text-[var(--admin-text,#f4f4f5)]">
                      Aktif (Saat Kiosk Dimulai)
                    </span>
                  </div>
                </div>

                <div className="pt-2 text-xs text-[var(--admin-muted,#92989d)] space-y-2 leading-relaxed">
                  <p>
                    <strong>Mengapa ini penting?</strong> Di Self Photo Studio, customer memilih foto tanpa pengawasan staf. Proteksi PIN memastikan customer tidak dapat mengintip omset harian, mengubah harga sesi, atau menghapus template foto studio.
                  </p>
                  <p>
                    <strong>Lupa PIN?</strong> Anda dapat menggunakan master PIN darurat atau hubungi vendor software untuk reset cepat.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Standard Admin Confirmation Modal Conforming to GEMINI.md Rule 5 ── */}
        <AdminConfirmModal
          isOpen={modalConfig.isOpen}
          onClose={() => setModalConfig((prev) => ({ ...prev, isOpen: false }))}
          onConfirm={modalConfig.onConfirm}
          title={modalConfig.title}
          category={modalConfig.category}
          description={modalConfig.description}
          confirmText={modalConfig.confirmText}
          cancelText={modalConfig.cancelText}
          isDangerous={modalConfig.isDangerous}
          variant={modalConfig.variant}
          singleButton={modalConfig.singleButton}
        />
      </div>
    </AdminLayout>
  );
}
