import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import {
  Copy,
  Check,
  MessageCircle,
  Camera,
  HardDrive,
  ExternalLink,
  RefreshCw,
  Send,
} from "lucide-react";
import { usePageTitle } from "../../hooks/usePageTitle";
import { AdminLayout } from "../components/AdminLayout";
import { AdminConfirmModal } from "../components/AdminConfirmModal";
import { CameraImportModal } from "../components/CameraImportModal";
import { useBranding } from "../../context/BrandingContext";
import { SoftcopyFlowSettings } from "../components/SoftcopyFlowSettings";
import { DriveStorageNotice, driveSize, type DriveStorage } from "../components/DriveStorageNotice";
import { useSecurity } from "../../context/SecurityContext";
import { FALLBACK_STUDIO_NAME, instagramTag } from "../../utils/studioIdentity";
import { reviewInviteAt } from "../../../backend/reviewInvite.js";

const API = "http://localhost:5000";

const getSapaan = () => {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "Selamat Pagi";
  if (hour >= 12 && hour < 15) return "Selamat Siang";
  if (hour >= 15 && hour < 19) return "Selamat Sore";
  return "Selamat Malam";
};

/** Progress of "Unggah Antrean" on the server (backend/queueJob.js). */
type QueueJob = {
  running: boolean;
  /** Started by the kiosk itself (a retry), not by the button. */
  auto: boolean;
  /** After a problem that hits every session (offline, Drive full, login): no automatic try before this. */
  autoPausedUntil: string | null;
  autoPausedKind?: string | null;
  total: number;
  done: number;
  current: { folder: string; uploaded: number; total: number } | null;
  results: { folder: string; success: boolean; error?: string }[];
};

const clockLabel = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

/** "Dewi · 14.32"; older folders are named after the session id, so the name comes from its record. */
function queueItemTitle({ folderName, sessionInfo }: { folderName: string; sessionInfo?: any }) {
  if (!sessionInfo) return folderName;
  return [sessionInfo.customerName || "Customer", sessionInfo.time].filter(Boolean).join(" · ");
}

/** Google's sign-in link, for when the browser does not open by itself. */
function DriveAuthLink({ link }: { link: string }) {
  return (
    <div className="mt-3 max-w-2xl rounded-xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-canvas,#111114)] p-3">
      <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Browser tidak terbuka? Salin link ini ke browser di komputer ini (link berlaku 10 menit):</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate text-[11px] text-[var(--admin-secondary,#c3c7ca)]">{link}</code>
        <button type="button" onClick={async () => { await navigator.clipboard.writeText(link); notify.success("Link Disalin", "Tempel di browser di komputer ini."); }} className="shrink-0 rounded-full bg-[var(--admin-raised,#292b2f)] px-3 py-1 text-[11px] text-[var(--admin-text,#f4f4f5)]">Salin</button>
      </div>
    </div>
  );
}

export function AdminMessagePage() {
  // Staff PIN: send softcopies and pull photos; connecting Drive and the storage page are the owner's.
  const isStaff = useSecurity().role === "staff";
  usePageTitle("Pesan Softcopy");
  const navigate = useNavigate();
  // Branch-aware: address, phone & Instagram of this computer's cabang.
  const { effectiveBranding: branding } = useBranding();

  const [cameraImportOpen, setCameraImportOpen] = useState(false);
  const [name, setName] = useState("");
  const [driveLink, setDriveLink] = useState("");
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [copied, setCopied] = useState(false);
  const [errors, setErrors] = useState<{
    name?: string;
    driveLink?: string;
    phone?: string;
  }>({});

  const [uploadStatus, setUploadStatus] = useState<{
    isUploading: boolean;
    folderName: string;
    customerName: string;
    total: number;
    uploaded: number;
    percent: number;
    currentFile: string;
    error?: string;
  } | null>(null);

  const [latestSession, setLatestSession] = useState<{
    customerName?: string;
    folderName?: string;
    webViewLink?: string;
  } | null>(null);

  const [gdriveAuthStatus, setGdriveAuthStatus] = useState<{
    connected: boolean;
    notConnected?: boolean;
    canConnect?: boolean;
    email?: string | null;
    folderName?: string;
    folderUrl?: string;
    legacyFolder?: boolean;
    isTokenExpired?: boolean;
    error?: string;
    /** Uploads use the Google Drive the owner connected in the panel (one login for every booth). */
    viaPanel?: boolean;
    /** Changes with every sign-in on this computer. */
    connectedAt?: string | null;
    storage?: DriveStorage;
    panel?: { connected: boolean; needsReconnect: boolean; email?: string | null };
  } | null>(null);
  // Google sign-in link, shown so it can be copied when the browser does not open by itself.
  const [driveAuthLink, setDriveAuthLink] = useState<string | null>(null);

  const [pendingQueue, setPendingQueue] = useState<
    Array<{
      folderName: string;
      fileCount: number;
      uploadedCount?: number;
      lastError?: string | null;
      sessionInfo?: any;
    }>
  >([]);
  // "Unggah Antrean" runs on the server; this follows it, also after the page was reloaded.
  const [queueJob, setQueueJob] = useState<QueueJob | null>(null);
  const uploadingQueue = queueJob?.running ?? false;
  const wasUploadingQueue = useRef(false);
  // Google's own numbers; when it gives none, an upload that was refused for lack of space.
  const driveLevel = !gdriveAuthStatus?.connected ? null
    : gdriveAuthStatus.storage?.level ?? (queueJob?.autoPausedKind === "quota" ? "full" : null);
  const loginPoll = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const [authorizingDrive, setAuthorizingDrive] = useState(false);
  const [clearingPhotos, setClearingPhotos] = useState(false);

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

  const fetchUploadStatus = () => {
    fetch(`${API}/api/gdrive-upload-status`)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.total > 0) {
          setUploadStatus(data);
        }
      })
      .catch(() => {});
  };

  const checkGdriveStatus = () => {
    fetch(`${API}/api/gdrive-auth-status`)
      .then((r) => r.json())
      .then((d) => setGdriveAuthStatus(d))
      .catch(() =>
        setGdriveAuthStatus({ connected: false, error: "Server offline" }),
      );

  };

  const fetchPendingQueue = () => {
    fetch(`${API}/api/gdrive-pending-queue`)
      .then((r) => r.json())
      .then((d) => {
        setPendingQueue(d.queue || []);
        setQueueJob(d.job || null);
      })
      .catch(() => {});
  };

  // Tell the result once, when an upload started with the button ends. Automatic retries stay quiet.
  useEffect(() => {
    if (wasUploadingQueue.current && queueJob && !queueJob.running && !queueJob.auto) {
      const failed = queueJob.results.filter((r) => !r.success).length;
      const uploaded = queueJob.results.length - failed;
      if (failed) notify.error("Sebagian Antrean Belum Terunggah", `${uploaded} sesi terunggah, ${failed} belum. Alasannya ada di daftar antrean; fotonya tetap aman di komputer ini.`);
      else notify.success("Antrean Selesai Diunggah", `${uploaded} sesi sudah ada di Google Drive.`);
    }
    wasUploadingQueue.current = uploadingQueue;
  }, [queueJob, uploadingQueue]);

  const fetchLatestSession = () => {
    fetch(`${API}/api/latest-session-drive`)
      .then((res) => res.json())
      .then((data) => {
        if (data?.webViewLink) {
          setLatestSession(data);
          setDriveLink((prev) => (prev ? prev : data.webViewLink));
          if (data.customerName) {
            setName((prev) => (prev ? prev : data.customerName));
          }
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetchUploadStatus();
    checkGdriveStatus();
    fetchPendingQueue();
    fetchLatestSession();

    const intervalStatus = setInterval(() => {
      fetchUploadStatus();
      fetchPendingQueue();
    }, 2500);
    const intervalAuth = setInterval(checkGdriveStatus, 5000);

    return () => {
      clearInterval(intervalStatus);
      clearInterval(intervalAuth);
      clearInterval(loginPoll.current);
    };
  }, []);

  // Sign in with the studio's own Google account. The kiosk server makes Google's sign-in link; it
  // opens in the browser, and Google sends the browser back to the kiosk server when done.
  // Also used to change accounts: the old one stays connected until the new sign-in is finished.
  const handleTriggerAuth = async () => {
    const before = gdriveAuthStatus?.connected ? gdriveAuthStatus : null;
    try {
      setAuthorizingDrive(true);
      const res = await fetch(`${API}/api/gdrive/connect`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.authUrl) {
        notify.error("Google Drive Belum Bisa Disambungkan", data.error || "Server kiosk tidak membuat link login.");
        return;
      }
      setDriveAuthLink(data.authUrl);
      window.open(data.authUrl, "_blank", "noopener");
      notify.info("Login Google Drive", "Login dengan akun Google studio di browser yang terbuka, lalu izinkan akses. Status di halaman ini berubah sendiri.");
      // Check often until the sign-in finishes (up to 5 minutes).
      const until = Date.now() + 5 * 60_000;
      clearInterval(loginPoll.current);
      const poll = loginPoll.current = setInterval(async () => {
        try {
          const st = await (await fetch(`${API}/api/gdrive-auth-status`)).json();
          if (st.connected && (!before || st.connectedAt !== (before.connectedAt ?? null))) {
            clearInterval(poll);
            setGdriveAuthStatus(st);
            setDriveAuthLink(null);
            if (before?.email && before.email === st.email) notify.info("Akunnya Masih Sama", `Kamu login lagi dengan ${st.email}. Untuk pindah, klik Ganti akun dan pilih akun lain.`);
            else notify.success(before ? "Akun Google Drive Diganti" : "Google Drive Tersambung", `Softcopy masuk ke folder "${st.folderName}"${st.email ? ` di ${st.email}` : ""}.`);
          }
        } catch {}
        if (Date.now() > until) clearInterval(poll);
      }, 2000);
    } catch {
      notify.error("Gagal Memulai Login", "Tidak dapat menghubungi server kiosk.");
    } finally {
      setTimeout(() => setAuthorizingDrive(false), 1500);
    }
  };

  const handleSwitchDrive = () => {
    setModalConfig({
      isOpen: true,
      title: "Ganti Akun Google Drive?",
      category: "Google Drive",
      description: "Login dengan akun baru di browser. Akun lama tetap dipakai sampai login selesai. Setelah itu antrean diunggah ke akun baru, dan link yang sudah dikirim ke customer tetap berlaku selama file di akun lama tidak dihapus.",
      confirmText: "Lanjut Login",
      cancelText: "Batal",
      variant: "info",
      onConfirm: handleTriggerAuth,
    });
  };

  const handleDisconnectDrive = () => {
    setModalConfig({
      isOpen: true,
      title: "Putuskan Google Drive?",
      category: "Google Drive",
      description: `Komputer ini berhenti mengunggah ke ${gdriveAuthStatus?.email || "akun Google ini"}. File yang sudah ada di Drive tidak dihapus. Foto sesi berikutnya disimpan di antrean lokal sampai Drive disambungkan lagi.`,
      confirmText: "Putuskan",
      cancelText: "Batal",
      isDangerous: true,
      variant: "danger",
      onConfirm: async () => {
        await fetch(`${API}/api/gdrive/disconnect`, { method: "POST" });
        setDriveAuthLink(null);
        checkGdriveStatus();
        notify.success("Google Drive Diputus", "Sambungkan lagi dengan akun Google studio kapan saja.");
      },
    });
  };

  const handleUploadPendingQueue = () => {
    setModalConfig({
      isOpen: true,
      title: `Unggah ${pendingQueue.length} Antrian Sesi?`,
      category: "Sinkronisasi Google Drive",
      description: "Sesi diunggah satu per satu di latar belakang. Halaman ini boleh ditutup, tapi aplikasinya harus tetap menyala sampai selesai.",
      confirmText: "Mulai Unggah",
      cancelText: "Batal",
      variant: "info",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API}/api/gdrive-upload-pending`, { method: "POST" });
          const data = await res.json();
          if (!data.success) {
            notify.error("Gagal Mengunggah Antrean", data.error || "Antrean tidak bisa diunggah.");
            return;
          }
          setQueueJob(data.job || null);
          fetchPendingQueue();
        } catch (err: any) {
          notify.error("Gagal Mengirim Perintah", "Server kiosk tidak bisa dihubungi: " + err.message);
        }
      },
    });
  };

  const handleClearPhotos = () => {
    setModalConfig({
      isOpen: true,
      title: "Kosongkan Foto Kamera?",
      category: "Persiapan Sesi Baru",
      description:
        "Foto jepretan di folder kamera aktif akan dibersihkan agar siap digunakan oleh customer berikutnya. (File antrian upload Google Drive di background tetap aman & terlindungi).",
      confirmText: "Kosongkan Kamera",
      cancelText: "Batal",
      isDangerous: true,
      variant: "warning",
      onConfirm: async () => {
        try {
          setClearingPhotos(true);
          const res = await fetch(`${API}/api/clear-photos`, {
            method: "POST",
          });
          const data = await res.json();
          if (data.success) {
            notify.success("Kamera Siap Dipakai", `Berhasil mengosongkan ${data.cleared} foto dari folder kamera aktif.`);
          } else {
            notify.error("Gagal Mengosongkan", "Tidak dapat membersihkan foto dari folder kamera.");
          }
        } catch (err: any) {
          notify.error("Gagal Menghubungi Server", err.message);
        } finally {
          setClearingPhotos(false);
        }
      },
    });
  };

  const validate = () => {
    const newErrors: { name?: string; driveLink?: string; phone?: string } = {};
    if (!name.trim()) newErrors.name = "Nama customer wajib diisi";
    if (!driveLink.trim()) newErrors.driveLink = "Link Google Drive wajib diisi";
    if (!phone.trim()) newErrors.phone = "Nomor WhatsApp wajib diisi";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleGenerate = () => {
    if (!validate()) return;
    const greeting = (branding?.whatsapp?.headerGreeting || "Halo Kakak {customerName}")
      .replace("{customerName}", name.trim());
    const intro = branding?.whatsapp?.introText || "Berikut kami kirimkan link Google Drive softcopy foto hari ini, silahkan dicek ya kak.";
    const igTag = instagramTag(branding);
    const review = reviewInviteAt(branding, "message");
    const disclaimer = branding?.whatsapp?.footerDisclaimer || "Mohon segera disimpan dikarenakan link akan expired dalam waktu 7 hari. Terima kasih kak, ditunggu kedatangannya yang selanjutnya!";

    const msg = `${greeting} ${getSapaan()}✨
${intro}

${driveLink.trim()}

${igTag ? `Jangan lupa tag kami yaa kak ${igTag}
` : ""}Kami meminta izin kedepannya jika kita posting foto kakak yaa🙏😊
${disclaimer}${review ? `\n\n${review.text}\n${review.url}` : ""}`;

    setMessage(msg.normalize("NFC"));
  };

  const handleCopy = async () => {
    if (!message) return;
    await navigator.clipboard.writeText(message);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleWhatsApp = async () => {
    if (!message || !phone) return;
    const cleanNumber = phone.replace(/^0/, "");
    const number = `62${cleanNumber}`;
    await navigator.clipboard.writeText(message);
    window.open(`https://wa.me/${number}`, "_blank");
  };

  return (
    <AdminLayout>
      <div className="w-full px-5 pb-8 pt-3 lg:px-[34px] space-y-7">
        {/* ── 1. HEADER & CONTROL ACTIONS ── */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[var(--admin-border,#2a2d2f)]">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">
              {isStaff ? "SOFTCOPY CUSTOMER" : "PENGIRIMAN & CLOUD DISK"}
            </p>
            <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] leading-[1.25] mt-1.5">
              {isStaff ? "Kirim Softcopy" : "Pesan Softcopy & Google Drive"}
            </h1>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.8] mt-1 max-w-2xl">
              {isStaff
                ? "Isi nama, link Google Drive, dan nomor WhatsApp customer, lalu kirim pesannya."
                : "Generate format pesan WhatsApp, pantau antrean upload Google Drive, serta kelola sinkronisasi sesi kamera."}
            </p>
          </div>

          {!isStaff && (
          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setCameraImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer "
            >
              <Camera size={13} />
              <span>Tarik Foto Kamera</span>
            </button>

            {!isStaff && <button
              type="button"
              onClick={() => navigate("/admin/storage")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer"
            >
              <HardDrive size={13} />
              <span>Storage PC</span>
            </button>}

            <button
              type="button"
              onClick={handleClearPhotos}
              disabled={clearingPhotos}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40"
              title="Bersihkan folder jepretan kamera aktif untuk sesi customer baru"
            >
              <RefreshCw size={13} className={clearingPhotos ? "animate-spin" : ""} />
              <span>{clearingPhotos ? "Mengosongkan..." : "Reset Kamera"}</span>
            </button>
          </div>
          )}
        </div>

        {/* ── Alur Softcopy di Kiosk + what the kiosk could not send ── */}
        <SoftcopyFlowSettings
          onUsePending={(item) => {
            setName(item.customerName || "Kak");
            setDriveLink(item.webViewLink);
            setPhone(item.phone.replace(/^0/, ""));
            setMessage("");
            setErrors({});
            document.getElementById("softcopy-message-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />

        {/* ── 2. 4 EXECUTIVE STATUS METRICS (owner only: staff just send) ── */}
        {!isStaff && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Koneksi Google Drive</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-tight flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    driveLevel === "full" ? "bg-[var(--admin-danger,#f18e9a)]" : gdriveAuthStatus?.connected && driveLevel !== "low" ? "bg-[#c9d2e1]" : "bg-[#d7b8d6]"
                  }`}
                />
                <span>
                  {gdriveAuthStatus?.connected
                    ? driveLevel === "full" ? "Drive Penuh" : "Terhubung"
                    : gdriveAuthStatus?.notConnected
                      ? "Belum Tersambung"
                      : gdriveAuthStatus?.isTokenExpired
                        ? "Perlu Login Ulang"
                        : "Terputus"}
                </span>
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate" title={gdriveAuthStatus?.email || undefined}>
                {gdriveAuthStatus?.connected
                  ? gdriveAuthStatus.email || "Akun Google studio"
                  : gdriveAuthStatus?.notConnected
                    ? "Belum disambungkan"
                    : "Login perlu diulang"}
              </p>
              {gdriveAuthStatus?.connected && (
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
                  {gdriveAuthStatus.folderUrl
                    ? <a href={gdriveAuthStatus.folderUrl} target="_blank" rel="noreferrer" className="hover:text-[var(--admin-text,#f4f4f5)]" title="Buka folder di Google Drive">{gdriveAuthStatus.folderName}</a>
                    : gdriveAuthStatus.folderName}
                  {gdriveAuthStatus.storage && ` · sisa ${driveSize(gdriveAuthStatus.storage.freeBytes)}`}
                </p>
              )}
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between gap-2 text-[12px] text-[var(--admin-muted,#92989d)]">
              {gdriveAuthStatus?.connected ? (
                gdriveAuthStatus.viaPanel
                  ? <span title="Disambungkan owner di panel (Pengaturan kiosk → Google Drive), berlaku untuk semua booth. Ganti akunnya juga di sana.">Lewat panel owner</span>
                  : <>
                      <button type="button" onClick={handleSwitchDrive} disabled={authorizingDrive} className="shrink-0 text-[var(--admin-text,#f4f4f5)] hover:underline disabled:opacity-50">Ganti akun</button>
                      <button type="button" onClick={handleDisconnectDrive} className="shrink-0 hover:text-[var(--admin-text,#f4f4f5)]">Putuskan</button>
                    </>
              ) : (
                <span>Otorisasi: Perlu Aksi</span>
              )}
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Antrean Upload Disk</span>
            <div>
              <div className="text-[28px] font-semibold text-[var(--admin-text,#f4f4f5)] font-mono tracking-tight">
                {pendingQueue.length}
                <span className="text-[14px] text-[var(--admin-muted,#92989d)] font-normal font-sans ml-1">sesi</span>
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                {pendingQueue.length > 0
                  ? "Tersimpan aman di folder antrean lokal"
                  : "Seluruh foto telah terunggah ke cloud"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Staging Antrean: Aman</span>
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Sesi Customer Terakhir</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] truncate tracking-tight">
                {latestSession?.customerName || "Belum Ada"}
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 truncate">
                {latestSession?.webViewLink ? "Link Drive siap dibagikan" : "Menunggu sesi Kiosk"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Status: {latestSession?.webViewLink ? "Tersedia" : "Standby"}</span>
            </div>
          </div>

          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
            <span className="text-[12px] font-medium text-[var(--admin-muted,#92989d)]">Format Pesan WhatsApp</span>
            <div>
              <div className="text-[18px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-tight">
                {message ? "Pesan Siap" : "Form Input"}
              </div>
              <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">
                {message ? "Teks telah digenerate" : "Lengkapi form customer"}
              </p>
            </div>
            <div className="pt-2  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between text-[12px] text-[var(--admin-muted,#92989d)]">
              <span>Auto-copy clipboard: Aktif</span>
            </div>
          </div>
        </div>

        )}

        {/* Staff: only whether the last session's photos are still uploading (its link is not ready yet). */}
        {isStaff && uploadStatus?.isUploading && uploadStatus.total > 0 && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl px-5 py-4 space-y-2">
            <p className="text-[13px] text-[var(--admin-text,#f4f4f5)]">
              Foto sesi terakhir masih diunggah ke Google Drive: {uploadStatus.uploaded} dari {uploadStatus.total} file ({uploadStatus.percent}%).
              Tunggu sampai selesai sebelum mengirim link.
            </p>
            <div className="w-full bg-[var(--admin-raised,#292b2f)] h-1.5 rounded-full overflow-hidden">
              <div className="h-full bg-[#c0d0e7] transition-all duration-300 rounded-full" style={{ width: `${Math.max(uploadStatus.percent, 3)}%` }} />
            </div>
          </div>
        )}

        {(driveLevel === "full" || (driveLevel === "low" && !isStaff)) && (
          <DriveStorageNotice level={driveLevel} storage={gdriveAuthStatus?.storage} email={gdriveAuthStatus?.email} viaPanel={gdriveAuthStatus?.viaPanel}
            isStaff={isStaff} switching={authorizingDrive} onSwitch={handleSwitchDrive} />
        )}
        {!isStaff && gdriveAuthStatus?.connected && driveAuthLink && <DriveAuthLink link={driveAuthLink} />}

        {/* ── 3. GOOGLE DRIVE BANNERS & LIVE UPLOAD PROGRESS (owner only) ── */}
        {!isStaff && (
        <div className="space-y-4">
          {/* Drive Auth Warning Banner */}
          {gdriveAuthStatus && !gdriveAuthStatus.connected && (
            <div className="p-5 border border-[var(--admin-border,#2a2d2f)] rounded-2xl bg-[var(--admin-card,#1c1f20)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#d7b8d6]" />
                  <strong className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                    {gdriveAuthStatus.panel?.needsReconnect
                      ? "Google Drive Studio Perlu Disambungkan Ulang"
                      : gdriveAuthStatus.notConnected
                      ? "Google Drive Belum Disambungkan"
                      : gdriveAuthStatus.isTokenExpired
                        ? "Login Google Drive Perlu Diulang"
                        : "Koneksi Google Drive Terputus"}
                  </strong>
                </div>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1 leading-[1.6] max-w-2xl">
                  {gdriveAuthStatus.panel?.needsReconnect
                    ? `Google menolak login Drive ${gdriveAuthStatus.panel.email || "studio"} yang disambungkan di panel owner. Owner perlu membuka panel → Pengaturan kiosk → Google Drive → Sambungkan ulang. Sementara itu foto aman di antrean lokal PC.`
                    : gdriveAuthStatus.notConnected
                    ? "Sambungkan dengan akun Google milik studio. Aplikasi membuat folder \"Pocip Softcopy\" di Drive studio dan hanya bisa mengakses file yang dibuatnya sendiri. Studio dengan banyak booth: owner cukup menyambungkan sekali di panel owner → Pengaturan kiosk → Google Drive."
                    : gdriveAuthStatus.isTokenExpired
                      ? "Login Google Drive sudah tidak berlaku. Login ulang agar foto sesi kembali otomatis ter-upload. Sementara itu foto aman di antrean lokal PC."
                      : `Koneksi Google Drive bermasalah (${gdriveAuthStatus.error || "Periksa koneksi internet"}). Foto sesi saat ini aman disimpan di antrean lokal PC.`}
                </p>
                {driveAuthLink && <DriveAuthLink link={driveAuthLink} />}
              </div>

              {isStaff ? (
                <p className="shrink-0 text-[12px] text-[var(--admin-muted,#92989d)]">Minta owner menyambungkan Google Drive.</p>
              ) : <button
                type="button"
                onClick={handleTriggerAuth}
                disabled={authorizingDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-50 "
              >
                <ExternalLink size={13} />
                <span>{authorizingDrive ? "Membuka Browser..." : gdriveAuthStatus.notConnected ? "Sambungkan Google Drive" : "Login Ulang Drive"}</span>
              </button>}
            </div>
          )}

          {/* Pending Queue Banner */}
          {(pendingQueue.length > 0 || uploadingQueue) && (
            <div className="p-5 border border-[var(--admin-border,#2a2d2f)] rounded-2xl bg-[var(--admin-card,#1c1f20)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#0284c7]" />
                    <strong className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]" aria-live="polite">
                      {uploadingQueue && queueJob
                        ? `Mengunggah sesi ${Math.min(queueJob.done + 1, queueJob.total)} dari ${queueJob.total}`
                        : `${pendingQueue.length} sesi belum ada di Google Drive`}
                    </strong>
                  </div>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1 leading-[1.6]">
                    {uploadingQueue
                      ? `${queueJob?.auto ? "Dicoba lagi otomatis" : "Berjalan"} di latar belakang. Biarkan aplikasi ini menyala sampai selesai.`
                      : driveLevel === "full"
                        ? "Fotonya aman di komputer ini dan diunggah sendiri setelah akun Drive diganti atau ruangnya dikosongkan."
                      : queueJob?.autoPausedUntil
                        ? `Fotonya aman di komputer ini. Kiosk mencoba lagi sendiri sekitar jam ${clockLabel(queueJob.autoPausedUntil)}.`
                        : "Fotonya aman di komputer ini. Kiosk mencoba mengunggahnya lagi sendiri, atau unggah sekarang dengan tombol ini."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleUploadPendingQueue}
                  disabled={(uploadingQueue && !queueJob?.auto) || !gdriveAuthStatus?.connected}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-40 "
                >
                  <HardDrive size={13} />
                  <span>{uploadingQueue && !queueJob?.auto ? "Sedang Mengunggah..." : "Unggah Antrean ke Drive"}</span>
                </button>
              </div>

              <ul className="max-h-72 overflow-y-auto divide-y divide-[var(--admin-border,#2a2d2f)] border-t border-[var(--admin-border,#2a2d2f)]">
                {pendingQueue.map((item) => {
                  const current = uploadingQueue && queueJob?.current?.folder === item.folderName ? queueJob.current : null;
                  const result = queueJob?.results.find((r) => r.folder === item.folderName);
                  const error = result?.error || (uploadingQueue && !result ? null : item.lastError);
                  const info = item.sessionInfo;
                  return (
                    <li key={item.folderName} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] text-[var(--admin-text,#f4f4f5)]">{queueItemTitle(item)}</p>
                        <p className="text-[12px] text-[var(--admin-muted,#92989d)]">
                          {[info?.date, `${item.fileCount} file`].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <p className={`text-[12px] sm:max-w-[55%] sm:text-right ${error && !current ? "text-[var(--admin-danger,#f18e9a)]" : "text-[var(--admin-secondary,#c3c7ca)]"}`}>
                        {current
                          ? current.total ? `Mengunggah ${current.uploaded} dari ${current.total} file` : "Menyiapkan folder..."
                          : error || (item.uploadedCount ? `${item.uploadedCount} file sudah terunggah, menunggu sisanya` : "Menunggu diunggah")}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Live Upload Status Panel */}
          {uploadStatus && uploadStatus.total > 0 && (
            <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      uploadStatus.isUploading ? "bg-[#d7b8d6]" : "bg-[#c9d2e1]"
                    }`}
                  />
                  <h3 className="text-[13px] font-semibold text-[var(--admin-text,#f4f4f5)]">
                    {uploadStatus.isUploading
                      ? "Status Upload Google Drive (Live)"
                      : uploadStatus.error ? "Sesi Terakhir Belum Selesai Diunggah" : "Upload Google Drive Selesai (100%)"}
                  </h3>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-mono text-[var(--admin-secondary,#c3c7ca)] bg-[var(--admin-card,#1c1f20)] px-2 py-0.5 rounded-[4px]">
                    {uploadStatus.folderName}
                  </span>
                  <span className="text-[12px] font-mono text-[var(--admin-text,#f4f4f5)] font-medium">
                    {uploadStatus.uploaded} / {uploadStatus.total} File ({uploadStatus.percent}%)
                  </span>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="w-full bg-[var(--admin-raised,#292b2f)] h-1.5 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#c0d0e7] transition-all duration-300 rounded-full"
                  style={{ width: `${Math.max(uploadStatus.percent, 3)}%` }}
                />
              </div>

              <div className="flex justify-between items-center text-[12px] text-[var(--admin-muted,#92989d)]">
                <span>
                  {uploadStatus.isUploading
                    ? `Mengunggah: ${uploadStatus.currentFile || "..."}`
                    : uploadStatus.error ? "Fotonya aman di antrean komputer ini." : "Semua foto berhasil terunggah ke Google Drive."}
                </span>
                <span className="font-mono">
                  {uploadStatus.uploaded} dari {uploadStatus.total} file
                </span>
              </div>
            </div>
          )}
        </div>

        )}

        {/* ── 4. TWO-COLUMN: INPUT FORM (6 cols) & WA PREVIEW (6 cols) ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Column 1: Input Data Customer (6 cols) */}
          <div id="softcopy-message-form" className="lg:col-span-6 scroll-mt-6 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Input Data Customer
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                Masukkan identitas dan link folder Google Drive untuk generate pesan softcopy.
              </p>
            </div>

            <div className="space-y-4 text-[13px]">
              {/* Nama Customer */}
              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Nama Customer
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (errors.name) setErrors((p) => ({ ...p, name: undefined }));
                  }}
                  placeholder="Contoh: Sarah"
                  className={`w-full px-3 py-2 border rounded-full text-[13px] outline-none transition-colors ${
                    errors.name
                      ? "border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-alert,#3b2d3c)]"
                      : "border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] bg-[var(--admin-card,#1c1f20)]"
                  }`}
                />
                {errors.name && (
                  <p className="text-[var(--admin-danger,#f18e9a)] text-[12px] mt-1 font-medium">{errors.name}</p>
                )}
              </div>

              {/* Link Google Drive */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] text-[12px]">
                    Link Google Drive
                  </label>
                  {latestSession?.webViewLink && (
                    <button
                      type="button"
                      onClick={() => {
                        setDriveLink(latestSession.webViewLink || "");
                        if (latestSession.customerName) setName(latestSession.customerName);
                      }}
                      className="text-[12px] text-[var(--admin-secondary,#c3c7ca)] hover:text-[var(--admin-text,#f4f4f5)] bg-[var(--admin-card,#1c1f20)] hover:bg-[var(--admin-raised,#292b2f)] px-2 py-0.5 rounded-[4px] border border-[var(--admin-border,#2a2d2f)] transition-colors cursor-pointer"
                    >
                      ⚡ Isi dari Sesi Terakhir ({latestSession.customerName || "Customer"})
                    </button>
                  )}
                </div>
                <input
                  type="url"
                  value={driveLink}
                  onChange={(e) => {
                    setDriveLink(e.target.value);
                    if (errors.driveLink) setErrors((p) => ({ ...p, driveLink: undefined }));
                  }}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className={`w-full px-3 py-2 border rounded-full text-[13px] outline-none font-mono transition-colors ${
                    errors.driveLink
                      ? "border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-alert,#3b2d3c)]"
                      : "border-[var(--admin-border,#2a2d2f)] focus:border-[var(--admin-focus,#c0d0e7)] bg-[var(--admin-card,#1c1f20)]"
                  }`}
                />
                {errors.driveLink && (
                  <p className="text-[var(--admin-danger,#f18e9a)] text-[12px] mt-1 font-medium">{errors.driveLink}</p>
                )}
              </div>

              {/* Nomor WhatsApp */}
              <div>
                <label className="font-medium text-[var(--admin-secondary,#c3c7ca)] mb-1.5 block text-[12px]">
                  Nomor WhatsApp Customer
                </label>
                <div className="flex items-center border border-[var(--admin-border,#2a2d2f)] focus-within:border-[var(--admin-focus,#c0d0e7)] rounded-full overflow-hidden bg-[var(--admin-card,#1c1f20)]">
                  <span className="bg-[var(--admin-card,#1c1f20)] border-r border-[var(--admin-border,#2a2d2f)] px-3 py-2 text-[12px] font-mono text-[var(--admin-secondary,#c3c7ca)] shrink-0 font-medium">
                    +62
                  </span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, "");
                      setPhone(val);
                      if (errors.phone) setErrors((p) => ({ ...p, phone: undefined }));
                    }}
                    placeholder="81234567890"
                    className="flex-1 px-3 py-2 text-[13px] outline-none font-mono"
                  />
                </div>
                {errors.phone && (
                  <p className="text-[var(--admin-danger,#f18e9a)] text-[12px] mt-1 font-medium">{errors.phone}</p>
                )}
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-1">
                  Ketik tanpa angka 0 di depan (contoh: 81234567890)
                </p>
              </div>

              {/* Generate Button */}
              <button
                type="button"
                onClick={handleGenerate}
                className="w-full py-2.5 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[12px] font-medium transition-colors cursor-pointer "
              >
                <span>Generate Format Pesan</span>
              </button>

              {/* Quick Actions after generated */}
              {message && (
                <div className="flex gap-2.5 pt-3  border-[var(--admin-border,#2a2d2f)]">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="flex-1 py-2 text-[12px] font-medium border border-[var(--admin-border,#2a2d2f)] rounded-full bg-[var(--admin-card,#1c1f20)] text-[var(--admin-text,#f4f4f5)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check size={13} className="text-[var(--admin-accent-text,#c9d2e1)]" />
                        <span className="text-[var(--admin-accent-text,#c9d2e1)] font-semibold">Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy size={13} />
                        <span>Salin Pesan</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleWhatsApp}
                    className="flex-1 py-2 text-[12px] font-medium rounded-full bg-[#c9d2e1] text-[#111b23] hover:bg-[#c9d2e1] transition-colors flex items-center justify-center gap-1.5 cursor-pointer "
                  >
                    <Send size={13} />
                    <span>Buka WhatsApp</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Column 2: WhatsApp Preview (6 cols) */}
          <div className="lg:col-span-6 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Pratinjau Pesan WhatsApp
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-0.5">
                Simulasi tampilan teks yang akan diterima oleh customer di ponsel mereka.
              </p>
            </div>

            {message ? (
              <div className="space-y-4">
                {/* Bubble Container */}
                <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-4">
                  {/* Sender Header */}
                  <div className="flex items-center gap-2.5 pb-2.5 mb-2.5  border-[var(--admin-border,#2a2d2f)]">
                    <div className="w-7 h-7 bg-[#c0d0e7] rounded-full flex items-center justify-center shrink-0">
                      <span className="text-white text-[12px] font-semibold">
                        {branding?.studioName ? branding.studioName.slice(0, 2).toUpperCase() : "IG"}
                      </span>
                    </div>
                    <div>
                      <p className="font-semibold text-[13px] text-[var(--admin-text,#f4f4f5)] leading-tight">
                        {branding?.studioName || FALLBACK_STUDIO_NAME}
                      </p>
                      <p className="text-[12px] text-[var(--admin-muted,#92989d)]">Pesan Keluar</p>
                    </div>
                  </div>

                  {/* Message Bubble */}
                  <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl rounded-tl-none p-4 ">
                    <p className="text-[12px] leading-relaxed whitespace-pre-line text-[var(--admin-text,#f4f4f5)]">
                      {message}
                    </p>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] text-right mt-2 font-mono">
                      {new Date().toLocaleTimeString("id-ID", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>

                {/* Raw Textbox */}
                {!isStaff && (
                <div>
                  <label className="text-[12px] font-medium text-[var(--admin-muted,#92989d)] mb-1 block">
                    Teks Mentah (Clipboard):
                  </label>
                  <textarea
                    readOnly
                    value={message}
                    rows={6}
                    className="w-full border border-[var(--admin-border,#2a2d2f)] rounded-lg px-3 py-2 text-[12px] font-mono text-[var(--admin-secondary,#c3c7ca)] bg-[var(--admin-canvas,#111114)] resize-none outline-none leading-relaxed"
                  />
                </div>
                )}
              </div>
            ) : (
              <div className="py-20 text-center space-y-2 border border-dashed border-[var(--admin-border,#2a2d2f)] rounded-2xl bg-[var(--admin-card,#1c1f20)] p-6">
                <p className="text-[14px] font-medium text-[var(--admin-text,#f4f4f5)]">
                  Pesan belum digenerate
                </p>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] max-w-sm mx-auto">
                  Lengkapi nama customer, link Google Drive, dan nomor WhatsApp di form sebelah kiri, lalu klik tombol "Generate Format Pesan".
                </p>
              </div>
            )}
          </div>
        </div>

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

      <CameraImportModal
        isOpen={cameraImportOpen}
        onClose={() => setCameraImportOpen(false)}
      />
    </AdminLayout>
  );
}
