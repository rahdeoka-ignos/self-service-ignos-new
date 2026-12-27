import { useSecurity } from "../../context/SecurityContext";
import { AdminPinModal } from "./AdminPinModal";
import { apiFetch as fetch } from "../../utils/api";
import { useState, useEffect, useRef, useMemo } from "react";
import { CameraPhotoGrid, CAMERA_API, type GridPhoto } from "./CameraPhotoGrid";
import type { WebBooking } from "../../types/booking";
import { rupiah } from "../../utils/sessionBill";
import {
  Camera,
  FolderOpen,
  X,
  UploadCloud,
  Trash2,
  HardDrive,
  Clock,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowRight,
} from "lucide-react";

interface SendTarget {
  id: string;
  name: string;
  branch?: string | null;
  online: boolean;
  reachable: boolean;
  busy: boolean;
  screen: string | null;
  /** Booth app version (reported from 1.0.15). */
  appVersion?: string | null;
  /** False for a booth on an app version older than 1.0.14 (cannot take photos from here). */
  canReceive?: boolean;
}

interface CameraPreset {
  id: string;
  name: string;
  path: string;
  defaultMinutes: number;
  isConnected?: boolean;
  detectedFolders?: string[];
}

interface PhotoCandidate extends GridPhoto {
  selected: boolean;
}

interface ScanResult {
  scanId?: string;
  deviceName?: string | null;
  importedCount?: number;
  candidates?: PhotoCandidate[];
  toleranceCount?: number; fallbackCount?: number; unknownCount?: number;
  gaps?: unknown[];
  success: boolean;
  error?: string;
  activeFolder?: string;
  activeFolderPath?: string;
  totalFound: number;
  totalBytes?: number;
  formattedTotalSize?: string;
  earliestTime?: string | null;
  latestTime?: string | null;
  previews?: Array<{
    name: string;
    fullPath: string;
    timeFormatted: string;
    previewUrl: string;
  }>;
}

interface CameraImportConfig {
  selectedPreset: string;
  presets: Record<string, CameraPreset>;
  lastImport: {
    timestamp: string;
    preset: string;
    count: number;
    bytes: number;
    formattedSize: string;
    earliestTime?: string;
    latestTime?: string;
  } | null;
}

const DEFAULT_CONFIG: CameraImportConfig = {
  selectedPreset: "studio",
  presets: {
    studio: {
      id: "studio",
      name: "Foto Studio (Fujifilm X-S10)",
      path: "D:\\DCIM",
      defaultMinutes: 30,
      isConnected: false,
    },
    fotobox: {
      id: "fotobox",
      name: "SD Card / Card Reader",
      path: "E:\\DCIM",
      defaultMinutes: 30,
      isConnected: false,
    },
    custom: {
      id: "custom",
      name: "Folder Kustom",
      path: "",
      defaultMinutes: 30,
      isConnected: false,
    },
  },
  lastImport: null,
};

const API = CAMERA_API;

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

// Set when the modal is opened because a camera/card reader was just plugged in.
export interface CameraAutoRequest {
  key: number;
  presetId: string;
  path?: string;
}

interface CameraImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess?: () => void;
  autoRequest?: CameraAutoRequest;
}

export function CameraImportModal(props: CameraImportModalProps) {
  const { isAuthenticated } = useSecurity();
  if (!props.isOpen) return null;
  if (!isAuthenticated) return <AdminPinModal isOpen onClose={props.onClose} onSuccess={() => {}} />;
  return <AuthenticatedCameraImportModal {...props} />;
}

function AuthenticatedCameraImportModal({
  isOpen,
  onClose,
  onImportSuccess,
  autoRequest,
}: CameraImportModalProps) {
  const [activeTab, setActiveTab] = useState<"dragdrop" | "auto">("auto");

  const [configLoaded, setConfigLoaded] = useState(false);
  const [config, setConfig] = useState<CameraImportConfig>(DEFAULT_CONFIG);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("studio");
  const [timeFilter, setTimeFilter] = useState<string>("30_min");
  const [clearExisting, setClearExisting] = useState<boolean>(true);

  // Path editor
  const [editingPath, setEditingPath] = useState(false);
  const [customPathInput, setCustomPathInput] = useState("D:\\DCIM");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmImported, setConfirmImported] = useState(false);
  // A card reader may appear on another drive letter than the saved preset path.
  const pathOverride = useRef<{ presetId: string; path: string } | null>(null);
  const handledAuto = useRef<number | null>(null);
  const [gridHeight, setGridHeight] = useState(() => (typeof window === "undefined" ? 480 : Math.max(260, Math.min(620, window.innerHeight - 450))));
  const [customMinutes, setCustomMinutes] = useState(30);
  const scanSequence = useRef(0);
  const [progressText, setProgressText] = useState("");
  // Auto-Scan state
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const candidates = scanResult?.candidates || [];
  const selectedPhotos = useMemo(() => candidates.filter((f) => selectedIds.has(f.id)), [candidates, selectedIds]);
  const recommendedIds = useMemo(() => new Set(candidates.filter((f) => f.selected).map((f) => f.id)), [candidates]);
  const selectedImported = selectedPhotos.filter((f) => f.importedAt);
  const lastImportedAt = selectedImported.map((f) => f.importedAt!).sort().at(-1);
  useEffect(() => { setConfirmImported(false); }, [selectedIds]);
  useEffect(() => {
    const onResize = () => setGridHeight(Math.max(260, Math.min(620, window.innerHeight - 450)));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);



  // Drag & Drop State
  const [draggedFiles, setDraggedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<Array<{ name: string; url: string; size: number }>>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Kirim ke booth: on the cashier computer (print hub) photos can go to a booth instead of here.
  const [hubRole, setHubRole] = useState<string>("off");
  const [targets, setTargets] = useState<SendTarget[]>([]);
  const [targetId, setTargetId] = useState<string>("");
  const [busyPrompt, setBusyPrompt] = useState<{ screen: string | null; message: string } | null>(null);
  const target = targets.find((t) => t.id === targetId) || null;
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${API}/api/photo-send/targets`);
        const data = await res.json();
        if (!alive || !res.ok || !data.success) return;
        setHubRole(data.role || "off");
        setTargets(data.targets || []);
      } catch { /* no list: photos go to this computer */ }
    };
    void load();
    const timer = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(timer); };
  }, [isOpen]);
  useEffect(() => { setBusyPrompt(null); }, [targetId]);

  // Who the photos are for: required, it names the customer's folders (Google Drive, Hasil Booth).
  const [customerName, setCustomerName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const nameReady = customerName.trim().length > 0;

  // Studios with the booking web: whose booking these photos are (its price and deposit come along).
  const [bookings, setBookings] = useState<WebBooking[]>([]);
  const [bookingId, setBookingId] = useState<number | null>(null);
  const booking = bookings.find((b) => b.id === bookingId) || null;
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`${API}/api/web-bookings?fresh=1`);
        const data = await res.json();
        if (alive && res.ok && data.success) setBookings(data.connected ? data.bookings : []);
      } catch { /* the list stays as it was */ }
    };
    void load();
    const timer = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(timer); };
  }, [isOpen]);
  const pickBooking = (id: number | null) => {
    const next = bookings.find((b) => b.id === id) || null;
    // The name follows the booking unless the staff typed another one.
    if (!customerName.trim() || customerName === booking?.name.slice(0, 40)) setCustomerName(next ? next.name.slice(0, 40) : "");
    setBookingId(id);
  };

  // Upload & Progress state
  const [importing, setImporting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [importSuccessData, setImportSuccessData] = useState<{
    count: number;
    folder: string;
    sourceName: string;
    timestamp: string;
    targetName?: string;
    customerName?: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const fetchConfig = async (initialize = false) => {
    try {
      const res = await fetch(`${API}/api/camera-import/config`);
      if (res.ok) {
        const text = await res.text();
        try {
          const data = JSON.parse(text);
          setConfig(data);
          const initialPreset = autoRequest?.presetId && data.presets?.[autoRequest.presetId] ? autoRequest.presetId : data.selectedPreset;
          if (initialize && initialPreset) {
            setSelectedPresetId(initialPreset);
            const activePreset = data.presets?.[initialPreset];
            const minutes = activePreset?.defaultMinutes || 30;
            setCustomMinutes(minutes);
            setTimeFilter([15, 20, 30, 45, 60].includes(minutes) ? `${minutes}_min` : "custom_min");
            if (activePreset?.path) {
              setCustomPathInput(activePreset.path);
            }
          }
        } catch {}
      }
    } catch (err) {
      console.warn("Backend /api/camera-import/config belum siap:", err);
    } finally { if (initialize) setConfigLoaded(true); }
  };

  const handleScan = async (presetId = selectedPresetId, filter = timeFilter, minutes = customMinutes) => {
    const sequence = ++scanSequence.current;
    setScanning(true); setScanResult(null); setSelectedIds(new Set()); setStatusMessage(null);
    try {
      const override = pathOverride.current?.presetId === presetId ? { customPath: pathOverride.current.path } : {};
      const res = await fetch(`${API}/api/camera-import/scan`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId, filter, minutes: filter === "custom_min" ? minutes : Number.parseInt(filter) || minutes, ...override }),
      });
      const data = await res.json();
      if (sequence !== scanSequence.current) return;
      if (!res.ok || !data.success) throw new Error(data.error || "Scan gagal.");
      setScanResult(data);
      setSelectedIds(new Set((data.candidates || []).filter((f: PhotoCandidate) => f.selected).map((f: PhotoCandidate) => f.id)));
    } catch (err: any) {
      if (sequence === scanSequence.current) setStatusMessage({ type: "error", text: err.message || "Koneksi ke backend gagal." });
    } finally { if (sequence === scanSequence.current) setScanning(false); }
  };

  useEffect(() => { if (isOpen) void fetchConfig(true); }, [isOpen]);
  useEffect(() => { if (autoRequest) setActiveTab("auto"); }, [autoRequest?.key]);
  useEffect(() => {
    if (!isOpen || !configLoaded || activeTab !== "auto") return;
    if (autoRequest && handledAuto.current !== autoRequest.key) {
      // Opened (or re-triggered) by plugging in a device: scan that device.
      handledAuto.current = autoRequest.key;
      pathOverride.current = autoRequest.path ? { presetId: autoRequest.presetId, path: autoRequest.path } : null;
      handleSelectPreset(autoRequest.presetId);
    } else void handleScan();
    return () => { scanSequence.current++; };
  }, [isOpen, activeTab, configLoaded, autoRequest?.key]);
  useEffect(() => {
    if (!importing || activeTab !== "auto") return;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await fetch(`${API}/api/camera-import/progress`);
        const data = await res.json();
        if (!stopped && data.scanId === scanResult?.scanId) setProgressText(
          data.phase === "copying" ? "Menyalin foto dari perangkat…" :
          data.phase === "verifying" ? `Memeriksa foto ${data.verified} dari ${data.total}…` :
          data.phase === "sending" ? `Mengirim ke ${target?.name || "booth"}: ${data.verified} dari ${data.total} foto…` :
          data.phase === "publishing" ? "Menyiapkan galeri pelanggan…" : "Menyelesaikan impor…");
      } catch {}
    };
    void poll(); const timer = setInterval(poll, 1000);
    return () => { stopped = true; clearInterval(timer); };
  }, [importing, activeTab, scanResult?.scanId, target?.name]);

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = config.presets[presetId];
    setCustomPathInput(preset?.path || "");
    const minutes = preset?.defaultMinutes || 30;
    const filter = [15, 20, 30, 45, 60].includes(minutes) ? `${minutes}_min` : "custom_min";
    setCustomMinutes(minutes); setTimeFilter(filter); void handleScan(presetId, filter, minutes);
  };
  const handleFilterChange = (filter: string) => {
    setTimeFilter(filter); void handleScan(selectedPresetId, filter);
  };
  const saveDuration = async () => {
    const minutes = timeFilter === "custom_min" ? customMinutes : Number.parseInt(timeFilter);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) return;
    try {
      const presets = { ...config.presets, [selectedPresetId]: { ...config.presets[selectedPresetId], defaultMinutes: minutes } };
      const res = await fetch(`${API}/api/camera-import/config`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ presets }) });
      if (!res.ok) throw new Error("Durasi gagal disimpan.");
      setConfig({ ...config, presets }); setStatusMessage({ type: "success", text: "Durasi bawaan tersimpan." });
    } catch (err: any) { setStatusMessage({ type: "error", text: err.message }); }
  };

  const handleSavePath = async () => {
    if (!config) return;
    try {
      const updatedPresets = { ...config.presets };
      if (updatedPresets[selectedPresetId]) {
        updatedPresets[selectedPresetId].path = customPathInput;
      }
      const res = await fetch(`${API}/api/camera-import/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedPreset: selectedPresetId,
          presets: updatedPresets,
        }),
      });
      if (res.ok) {
        setEditingPath(false);
        fetchConfig();
        handleScan(selectedPresetId, timeFilter);
      }
    } catch {}
  };

  // Drag & Drop
  const handleFilesAdded = (files: FileList | File[]) => {
    const validImages = Array.from(files).filter((f) =>
      /\.(jpg|jpeg|png|webp)$/i.test(f.name)
    );
    if (validImages.length === 0) {
      setStatusMessage({
        type: "error",
        text: "Hanya file gambar (.jpg, .jpeg, .png) yang didukung.",
      });
      return;
    }

    setDraggedFiles(validImages);
    setStatusMessage(null);

    const previews = validImages.slice(0, 6).map((file) => ({
      name: file.name,
      url: URL.createObjectURL(file),
      size: file.size,
    }));
    setFilePreviews(previews);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFilesAdded(e.dataTransfer.files);
    }
  };

  const handleUploadDraggedFiles = async (force = false) => {
    if (draggedFiles.length === 0) return;
    if (!nameReady) { setNameTouched(true); return; }
    try {
      setImporting(true);
      setUploadPercent(5);
      setStatusMessage(null);
      setBusyPrompt(null);

      const formData = new FormData();
      formData.append("clearExistingPhotos", String(clearExisting));
      formData.append("customerName", customerName.trim());
      if (booking) formData.append("booking", String(booking.id));
      if (target) {
        formData.append("target", target.id);
        if (force) formData.append("force", "true");
      }
      draggedFiles.forEach((file) => {
        formData.append("photos", file);
      });

      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API}/api/upload-photos`);
      xhr.withCredentials = true;
      const token = sessionStorage.getItem("ignos_admin_session_token");
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          setUploadPercent(percent);
        }
      };

      xhr.onload = () => {
        setImporting(false);
        // Same as apiFetch: an expired admin session asks for the PIN again.
        if (xhr.status === 401) window.dispatchEvent(new Event("ignos-auth-expired"));
        try {
          const res = JSON.parse(xhr.responseText);
          if (!res.success && res.busy) {
            setBusyPrompt({ screen: res.screen || null, message: res.error });
            return;
          }
          if (res.success) {
            setStatusMessage({
              type: "success",
              text: res.target ? res.message : `Berhasil mengunggah ${draggedFiles.length} foto ke Kiosk!`,
            });
            const now = new Date();
            const timeStr = now.toLocaleTimeString("id-ID", {
              timeZone: "Asia/Makassar",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            });

            setImportSuccessData({
              count: draggedFiles.length,
              folder: "Upload Drag & Drop",
              sourceName: "Tarik & Lepas File",
              timestamp: timeStr,
              targetName: res.target?.name,
              customerName: res.customerName || customerName.trim(),
            });
            setCustomerName("");
            setBookingId(null);
            setNameTouched(false);
            setDraggedFiles([]);
            setFilePreviews([]);
            if (onImportSuccess) onImportSuccess();
          } else {
            setStatusMessage({
              type: "error",
              text: res.error || "Gagal mengunggah foto.",
            });
          }
        } catch {
          setStatusMessage({
            type: "error",
            text: `Server mengembalikan respon error (${xhr.status}). Pastikan server.js sudah di-restart.`,
          });
        }
      };

      xhr.onerror = () => {
        setImporting(false);
        setStatusMessage({
          type: "error",
          text: "Koneksi ke backend gagal. Pastikan 'node server.js' sedang berjalan di port 5000.",
        });
      };

      xhr.send(formData);
    } catch (err: any) {
      setImporting(false);
      setStatusMessage({
        type: "error",
        text: "Gagal upload: " + err.message,
      });
    }
  };

  const handleExecuteImport = async (force = false) => {
    if (!scanResult?.scanId || scanning || importing || !selectedPhotos.length) return;
    if (!nameReady) { setNameTouched(true); return; }
    if (selectedImported.length && !confirmImported) { setConfirmImported(true); return; }
    try {
      setImporting(true);
      setStatusMessage(null);
      setBusyPrompt(null);
      const res = await fetch(`${API}/api/camera-import/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scanId: scanResult.scanId, ids: selectedPhotos.map((f) => f.id),
          clearExistingPhotos: clearExisting,
          customerName: customerName.trim(),
          ...(booking ? { booking: booking.id } : {}),
          ...(target ? { target: target.id, force } : {}),
        }),
      });

      const text = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(text);
      } catch {
        setStatusMessage({
          type: "error",
          text: `Gagal membaca respon server (${res.status}). Pastikan server.js telah di-restart.`,
        });
        return;
      }

      if (!data?.success && data?.busy) {
        setBusyPrompt({ screen: data.screen || null, message: data.error });
        return;
      }
      if (data?.success) {
        setStatusMessage({
          type: "success",
          text: data.message || `Berhasil menyalin ${data.count} foto ke Kiosk!`,
        });
        if (onImportSuccess) onImportSuccess();
        fetchConfig();
        const sourceName =
          selectedPresetId === "studio"
            ? "Kamera Studio (Fujifilm X-S10)"
            : selectedPresetId === "fotobox"
            ? "Card Reader (E:)"
            : "Folder Kustom";

        const now = new Date();
        const timeStr = now.toLocaleTimeString("id-ID", {
          timeZone: "Asia/Makassar",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });

        setImportSuccessData({
          count: data.count || scanResult?.totalFound || 0,
          folder: scanResult?.activeFolder || "DCIM",
          sourceName,
          timestamp: timeStr,
          targetName: data.target?.name,
          customerName: data.customerName || customerName.trim(),
        });
        setCustomerName("");
        setBookingId(null);
        setNameTouched(false);
      } else {
        setStatusMessage({
          type: "error",
          text: data?.error || "Gagal menyalin foto.",
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: "Gagal import: " + err.message,
      });
    } finally {
      setImporting(false);
    }
  };

  const handleOpenFolderExplorer = async () => {
    try {
      await fetch(`${API}/api/camera-import/open-folder`, { method: "POST" });
    } catch {}
  };

  if (!isOpen) return null;

  const currentPreset = config?.presets?.[selectedPresetId];
  const isConnected = currentPreset?.isConnected;
  const totalDraggedBytes = draggedFiles.reduce((acc, f) => acc + f.size, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 animate-in fade-in font-['Manrope',sans-serif]">
      <div className={`bg-white border border-[#e8e8e8] rounded-[14px] ${activeTab === "auto" && !importSuccessData ? "max-w-6xl" : "max-w-2xl"} w-full shadow-2xl flex flex-col max-h-[94vh] overflow-hidden text-[#202020] relative`}>
        
        {/* Header (Amara Villa Clean Style) */}
        <div className="px-6 py-4.5 border-b border-[#e8e8e8] flex items-center justify-between bg-white shrink-0">
          <div>
            <h2 className="text-[15px] font-semibold text-[#171717] tracking-tight leading-none">
              Import Foto Kamera
            </h2>
            <p className="text-[12px] text-[#888] mt-1 font-normal">
              Salin foto customer sesi ini langsung ke galeri Kiosk
            </p>
          </div>
          <button
            disabled={importing}
            onClick={() => {
              setImportSuccessData(null);
              onClose();
            }}
            className="w-8 h-8 rounded-[7px] hover:bg-[#f5f5f5] flex items-center justify-center text-[#888] hover:text-[#171717] transition-colors cursor-pointer"
            title="Tutup"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* ── Tabs (Amara Villa Minimal Underline Style) ── */}
        {!importSuccessData && (
          <div className="flex border-b border-[#e8e8e8] px-6 bg-white gap-6 shrink-0">
          <button
            type="button"
            disabled={importing} onClick={() => setActiveTab("dragdrop")}
            className={`py-3 text-[13px] font-medium border-b-2 transition-all cursor-pointer -mb-px ${
              activeTab === "dragdrop"
                ? "border-[#171717] text-[#171717] font-semibold"
                : "border-transparent text-[#777] hover:text-[#171717]"
            }`}
          >
            Tarik & Lepas (Drag & Drop) File
          </button>
          <button
            type="button"
            disabled={importing} onClick={() => setActiveTab("auto")}
            className={`py-3 text-[13px] font-medium border-b-2 transition-all cursor-pointer -mb-px ${
              activeTab === "auto"
                ? "border-[#171717] text-[#171717] font-semibold"
                : "border-transparent text-[#777] hover:text-[#171717]"
            }`}
          >
            Scan Kabel Kamera / SD Card
          </button>
          </div>
        )}

        {/* Content Body */}
        {/* Progress Transfer Overlay */}
        {importing && (
          <div className="absolute inset-0 bg-white/94 backdrop-blur-xs z-50 flex flex-col items-center justify-center p-6 text-center space-y-4 animate-in fade-in duration-200">
            <div className="w-16 h-16 rounded-full bg-[#f4f4f5] border border-[#e4e4e7] flex items-center justify-center text-[#171717] shadow-sm">
              <RefreshCw size={28} className="animate-spin text-[#171717]" />
            </div>

            <div className="space-y-1.5 max-w-sm">
              <h4 className="text-[17px] font-bold text-[#171717]">
                {target ? `Mengirim Foto ke ${target.name}...` : "Menyalin Foto ke Kiosk..."}
              </h4>
              <p className="text-[12px] text-[#666] leading-relaxed">
                {activeTab === "auto" ? progressText : target && uploadPercent >= 100 ? `Memeriksa dan mengirim ke ${target.name}…` : "Mengunggah foto…"} <strong>{activeTab === "auto" ? selectedPhotos.length : draggedFiles.length} foto</strong> untuk disiapkan di galeri.
              </p>
            </div>

            <div className="w-72 h-2 bg-[#f0f0f0] rounded-full overflow-hidden relative">
              <div className="h-full bg-[#171717] rounded-full w-2/3 animate-pulse"></div>
            </div>

            <p className="text-[11px] text-[#888] flex items-center gap-1.5 bg-[#fafafa] px-3 py-1.5 rounded-[6px] border border-[#eee]">
              <span>⚠️ Harap tidak mencabut kabel kamera atau menutup jendela ini.</span>
            </p>
          </div>
        )}

        <div className="p-6 overflow-y-auto space-y-5 bg-white">
          {importSuccessData ? (
            <div className="py-6 px-4 flex flex-col items-center justify-center text-center space-y-6 animate-in fade-in zoom-in-95 duration-200">
              <div className="relative">
                <div className="w-20 h-20 rounded-full bg-[#ecfdf5] border-2 border-[#a7f3d0] flex items-center justify-center text-[#059669] shadow-sm">
                  <CheckCircle2 size={44} strokeWidth={2.2} />
                </div>
                <div className="absolute -bottom-1 -right-1 bg-[#10b981] text-white p-1 rounded-full shadow">
                  <Sparkles size={14} />
                </div>
              </div>

              <div className="space-y-1.5 max-w-md">
                <h3 className="text-xl font-bold text-[#171717] tracking-tight">
                  Semua Foto Selesai Di-Import!
                </h3>
                <p className="text-[13px] text-[#666] leading-relaxed">
                  Sebanyak <strong className="text-[#171717] font-semibold">{importSuccessData.count} foto</strong> dari <strong>{importSuccessData.sourceName}</strong> {importSuccessData.targetName
                    ? <>telah terkirim ke <strong>{importSuccessData.targetName}</strong> dan siap dipilih customer di booth itu.</>
                    : "telah berhasil disalin dan siap dipilih customer di galeri Kiosk."}
                </p>
              </div>

              {/* Summary Details Box */}
              <div className="w-full max-w-md bg-[#fafafa] border border-[#e8e8e8] rounded-[12px] p-4 text-left text-[12px] space-y-2.5">
                {importSuccessData.customerName && (
                  <div className="flex items-center justify-between pb-2 border-b border-[#f0f0f0]">
                    <span className="text-[#777]">Nama Customer</span>
                    <span className="font-semibold text-[#171717]">{importSuccessData.customerName}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pb-2 border-b border-[#f0f0f0]">
                  <span className="text-[#777]">Folder Kamera</span>
                  <span className="font-mono font-medium text-[#171717] bg-white px-2 py-0.5 rounded border border-[#e4e4e7]">
                    📁 {importSuccessData.folder}
                  </span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-[#f0f0f0]">
                  <span className="text-[#777]">Total Foto Baru</span>
                  <span className="font-semibold text-[#059669] bg-[#ecfdf5] px-2 py-0.5 rounded border border-[#a7f3d0]">
                    ✓ {importSuccessData.count} Foto Siap Cetak
                  </span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-[#f0f0f0]">
                  <span className="text-[#777]">Waktu Selesai</span>
                  <span className="font-mono text-[#555]">{importSuccessData.timestamp} WITA</span>
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[#777]">{importSuccessData.targetName ? `Galeri ${importSuccessData.targetName}` : "Status Galeri Kiosk"}</span>
                  <span className="text-[#059669] font-medium flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#10b981] animate-pulse"></span>
                    Terupdate & Siap Pakai
                  </span>
                </div>
              </div>

              {/* Quick Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full max-w-md pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setImportSuccessData(null);
                    onClose();
                  }}
                  className="w-full py-2.5 px-4 bg-[#171717] hover:bg-[#333] text-white rounded-[8px] text-[13px] font-medium transition-all shadow-sm cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>{importSuccessData.targetName ? "Selesai" : "Lihat Foto di Galeri Kiosk"}</span>
                  {!importSuccessData.targetName && <ArrowRight size={14} />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setImportSuccessData(null);
                    handleScan(selectedPresetId, timeFilter);
                  }}
                  className="w-full py-2.5 px-4 bg-white border border-[#e0e0e0] text-[#555] hover:text-[#171717] hover:bg-[#fafafa] rounded-[8px] text-[13px] font-medium transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <RefreshCw size={13} />
                  <span>Import Sesi Lain</span>
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Status Message Alert */}
          {statusMessage && (
            <div
              className={`p-3.5 rounded-[9px] border flex items-center justify-between text-[12px] font-medium animate-in fade-in ${
                statusMessage.type === "success"
                  ? "bg-[#ecfdf5] border-[#a7f3d0] text-[#065f46]"
                  : "bg-[#fff1f2] border-[#fecdd3] text-[#9f1239]"
              }`}
            >
              <div className="flex items-center gap-2">
                {statusMessage.type === "success" ? (
                  <CheckCircle2 size={15} className="text-[#059669] shrink-0" />
                ) : (
                  <AlertTriangle size={15} className="text-[#e11d48] shrink-0" />
                )}
                <span>{statusMessage.text}</span>
              </div>
              <button
                onClick={() => setStatusMessage(null)}
                className="text-[#999] hover:text-[#333] cursor-pointer"
              >
                &times;
              </button>
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════ */}
          {/* TAB 1: DRAG & DROP ZONE (Clean Amara Style)                  */}
          {/* ═════════════════════════════════════════════════════════════ */}
          {activeTab === "dragdrop" && (
            <div className="space-y-4">
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`relative border-2 border-dashed rounded-[12px] p-8 text-center transition-all cursor-pointer flex flex-col items-center justify-center min-h-[220px] ${
                  isDragOver
                    ? "border-[#171717] bg-[#f8f8f8]"
                    : "border-[#e0e0e0] hover:border-[#171717] bg-[#fafafa] hover:bg-[#f6f6f6]"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/jpg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleFilesAdded(e.target.files);
                  }}
                />

                <div className="w-12 h-12 rounded-[10px] bg-[#171717] text-white flex items-center justify-center mb-3">
                  <UploadCloud size={22} strokeWidth={1.75} />
                </div>

                <h3 className="text-[14px] font-semibold text-[#171717] mb-1">
                  Tarik & Lepas (Drag & Drop) File Foto ke Sini
                </h3>
                <p className="text-[12px] text-[#777] max-w-sm mb-4 leading-relaxed font-normal">
                  Buka folder foto customer (atau hasil ekspor Lightroom) di Explorer/Finder, lalu seret file JPG ke dalam kotak ini
                </p>

                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white border border-[#e5e5e5] hover:border-[#171717] text-[#333] hover:text-[#171717] rounded-[6px] text-[12px] font-medium transition-all shadow-2xs"
                >
                  <FolderOpen size={13} className="text-[#666]" />
                  <span>Pilih File Manual</span>
                </button>
              </div>

              {/* Selected Files Preview */}
              {draggedFiles.length > 0 && (
                <div className="bg-white border border-[#e8e8e8] rounded-[10px] p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[#171717]">
                        {draggedFiles.length} File Foto Terpilih
                      </span>
                      <span className="text-[11px] font-mono text-[#888]">
                        ({formatBytes(totalDraggedBytes)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDraggedFiles([]);
                        setFilePreviews([]);
                      }}
                      className="text-[11px] text-[#e11d48] hover:text-[#9f1239] flex items-center gap-1 font-medium cursor-pointer"
                    >
                      <Trash2 size={12} />
                      <span>Batalkan</span>
                    </button>
                  </div>

                  <div>
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-[#999] mb-1.5">
                      Sampel Foto:
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {filePreviews.map((p, idx) => (
                        <div
                          key={idx}
                          className="aspect-square rounded-[6px] overflow-hidden border border-[#e8e8e8] bg-[#f9f9f9] relative"
                        >
                          <img
                            src={p.url}
                            alt={p.name}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[9px] font-mono px-1 py-0.5 truncate text-center">
                            {formatBytes(p.size)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {importing && (
                    <div className="space-y-1.5 pt-2 border-t border-[#f0f0f0]">
                      <div className="w-full bg-[#f0f0f0] h-1.5 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#171717] transition-all duration-200 rounded-full"
                          style={{ width: `${uploadPercent}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-[#777] font-mono">
                        <span>Sedang mengunggah ke Kiosk...</span>
                        <span>{uploadPercent}%</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════ */}
          {/* TAB 2: AUTO CABLE SCAN (Clean Amara Style)                   */}
          {/* ═════════════════════════════════════════════════════════════ */}
          {activeTab === "auto" && (
            <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
              <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-[10px] tracking-[0.14em] uppercase font-semibold text-[#888]">
                  SUMBER KAMERA
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {config &&
                    Object.values(config.presets).map((p) => {
                      const isSelected = selectedPresetId === p.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => handleSelectPreset(p.id)}
                          className={`p-3 rounded-[9px] border text-left transition-all cursor-pointer relative ${
                            isSelected
                              ? "bg-[#171717] text-white border-[#171717] shadow-2xs"
                              : "bg-white text-[#202020] border-[#e8e8e8] hover:bg-[#fafafa]"
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[13px] font-semibold leading-tight">
                              {p.name}
                            </span>
                            <span
                              className={`w-2 h-2 rounded-full ${
                                p.isConnected
                                  ? "bg-[#10b981]"
                                  : "bg-[#d4d4d8]"
                              }`}
                              title={p.isConnected ? "Terhubung" : "Belum dicolok"}
                            />
                          </div>
                          <div
                            className={`text-[10px] font-mono truncate ${
                              isSelected ? "text-[#a1a1aa]" : "text-[#888]"
                            }`}
                          >
                            {p.path || "(Belum ada path)"}
                          </div>
                        </button>
                      );
                    })}
                </div>
              </div>

              {/* Path Location */}
              <div className="bg-[#fafafa] border border-[#e8e8e8] rounded-[9px] p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between text-[12px]">
                  <div className="flex items-center gap-2 text-[#666] min-w-0">
                    <HardDrive size={13} className="text-[#888] shrink-0" />
                    <span className="font-medium truncate">
                      Path:{" "}
                      <code className="text-[#171717] font-mono text-[11px]">
                        {(pathOverride.current?.presetId === selectedPresetId && pathOverride.current.path) || currentPreset?.path || "Belum diatur"}
                      </code>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPath(!editingPath)}
                    className="text-[11px] text-[#666] hover:text-[#171717] font-semibold underline underline-offset-2 cursor-pointer shrink-0 ml-2"
                  >
                    {editingPath ? "Tutup" : "Ubah Path"}
                  </button>
                </div>

                {editingPath && (
                  <div className="pt-2 border-t border-[#e8e8e8] flex items-center gap-2">
                    <input
                      type="text"
                      value={customPathInput}
                      onChange={(e) => setCustomPathInput(e.target.value)}
                      placeholder="Contoh: D:\DCIM atau E:\DCIM"
                      className="flex-1 bg-white border border-[#e0e0e0] rounded-[6px] px-2.5 py-1.5 text-[12px] font-mono outline-none focus:border-[#171717]"
                    />
                    <button
                      type="button"
                      onClick={handleSavePath}
                      className="px-3 py-1.5 bg-[#171717] text-white rounded-[6px] text-[12px] font-medium hover:bg-[#333] transition-colors cursor-pointer"
                    >
                      Simpan
                    </button>
                  </div>
                )}
              </div>

              {/* Filter Durasi */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] tracking-[0.14em] uppercase font-semibold text-[#888] flex items-center gap-1.5">
                    <Clock size={11} className="text-[#888]" />
                    <span>DURASI SESI FOTO</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleScan(selectedPresetId, timeFilter)}
                    disabled={scanning}
                    className="text-[11px] text-[#777] hover:text-[#171717] flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={11} className={scanning ? "animate-spin" : ""} />
                    <span>Scan Ulang</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: "15_min", label: "15 Menit" },
                    { id: "20_min", label: "20 Menit" },
                    { id: "30_min", label: "30 Menit" },
                    { id: "45_min", label: "45 Menit" },
                    { id: "60_min", label: "60 Menit" },
                    { id: "custom_min", label: "Kustom" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => handleFilterChange(f.id)}
                      className={`py-2 px-2 text-center text-[12px] font-medium rounded-[7px] border transition-all cursor-pointer ${
                        timeFilter === f.id
                          ? "bg-[#171717] text-white border-[#171717] shadow-2xs"
                          : "bg-white text-[#555] border-[#e5e5e5] hover:bg-[#fafafa]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs">
                {timeFilter === "custom_min" && <label>Menit (1–180)
                  <input aria-label="Durasi kustom" type="number" min={1} max={180} value={customMinutes}
                    onChange={e => { const value = Number(e.target.value); setCustomMinutes(value); void handleScan(selectedPresetId, "custom_min", value); }} className="border rounded p-2 w-20 ml-2" />
                </label>}
                <button onClick={saveDuration} className="underline">Simpan sebagai durasi bawaan</button>
              </div>
              </div>

              {/* Scan Results: photo grid with Explorer-style selection */}
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[13px] font-semibold text-[#171717]">Foto di Perangkat</span>
                    {scanResult?.deviceName && (
                      <span className="text-[10px] font-mono bg-[#f4f4f5] text-[#52525b] px-2 py-0.5 rounded-[5px] border border-[#e4e4e7]">📷 {scanResult.deviceName}</span>
                    )}
                    {scanResult?.success && !scanning && <span className="text-[11px] text-[#888]">{candidates.length} foto</span>}
                  </div>
                  {scanResult?.success && !scanning && candidates.length > 0 && (
                    <div className="flex items-center gap-3 text-[11px] font-medium">
                      <button type="button" onClick={() => setSelectedIds(recommendedIds)} className="text-[#555] hover:text-[#171717] underline underline-offset-2 cursor-pointer">Kembali ke rekomendasi</button>
                      <button type="button" onClick={() => setSelectedIds(new Set(candidates.map((f) => f.id)))} className="text-[#555] hover:text-[#171717] underline underline-offset-2 cursor-pointer">Pilih semua</button>
                      <button type="button" onClick={() => setSelectedIds(new Set())} className="text-[#555] hover:text-[#171717] underline underline-offset-2 cursor-pointer">Kosongkan</button>
                    </div>
                  )}
                </div>

                {scanning ? (
                  <div className="py-16 text-center text-[#888] text-[12px] flex flex-col items-center gap-2 border border-[#e8e8e8] rounded-[10px]">
                    <RefreshCw size={16} className="animate-spin text-[#888]" />
                    <span>Membaca daftar foto di perangkat…</span>
                  </div>
                ) : !scanResult?.success ? (
                  <div className="py-10 px-4 text-center border border-[#e8e8e8] rounded-[10px]">
                    <p className="text-[12px] text-[#92400e] bg-[#fef3c7] border border-[#fde68a] rounded-[8px] p-3 font-medium inline-block">
                      Foto belum bisa dibaca. Pastikan kamera menyala dan kabel USB atau SD card terpasang, lalu klik Scan Ulang.
                    </p>
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="py-16 text-center text-[#888] text-[12px] border border-[#e8e8e8] rounded-[10px]">
                    Tidak ada foto JPG di perangkat ini.
                  </div>
                ) : (
                  <>
                    <CameraPhotoGrid photos={candidates} selected={selectedIds} onChange={setSelectedIds} height={gridHeight} />
                    <p className="text-[10.5px] text-[#888] leading-relaxed">
                      <strong className="text-[#555]">Klik</strong> pilih satu · <strong className="text-[#555]">Ctrl+klik</strong> tambah/kurangi · <strong className="text-[#555]">Shift+klik</strong> rentang · <strong className="text-[#555]">seret</strong> rentang · <strong className="text-[#555]">Ctrl+A</strong> semua · <strong className="text-[#555]">Esc</strong> kosongkan · <strong className="text-[#555]">klik dua kali</strong> lihat besar
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] bg-[#fafafa] border border-[#e8e8e8] rounded-[8px] px-3 py-2">
                      <span className="text-[#555]">
                        <strong className="text-[#171717]">{selectedPhotos.length} foto dipilih</strong>
                        {selectedPhotos.length > 0 && <> · {formatBytes(selectedPhotos.reduce((n, f) => n + (f.size || 0), 0))} · {selectedPhotos[0].timeFormatted} — {selectedPhotos[selectedPhotos.length - 1].timeFormatted}</>}
                      </span>
                      <span className="text-[#888]">
                        Rekomendasi {scanResult?.totalFound ?? 0} foto ({customMinutes && timeFilter === "custom_min" ? customMinutes : Number.parseInt(timeFilter)} menit terakhir){scanResult?.fallbackCount ? ` · ${scanResult.fallbackCount} foto memakai waktu file` : ""}
                      </span>
                    </div>
                    {selectedImported.length > 0 && (
                      <p className="text-[11.5px] text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded-[8px] px-3 py-2">
                        {selectedImported.length} foto yang dipilih sudah pernah diimpor
                        {lastImportedAt ? ` (terakhir ${new Date(lastImportedAt).toLocaleString("id-ID")})` : ""}.
                        {confirmImported ? " Klik Import sekali lagi untuk tetap mengimpor." : " Periksa apakah foto ini milik customer sebelumnya."}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Booking hari ini dari web booking studio; kosong kalau studionya tidak memakainya */}
          {bookings.length > 0 && (
            <div className="p-3 rounded-[9px] border bg-[#fafafa] border-[#e8e8e8]">
              <label htmlFor="import-booking" className="block text-[13px] font-medium text-[#171717]">Booking hari ini</label>
              <select
                id="import-booking"
                value={booking?.id ?? ""}
                disabled={importing}
                onChange={(e) => pickBooking(Number(e.target.value) || null)}
                className="mt-2 w-full px-3 py-2 text-[13px] bg-white border border-[#e5e5e5] rounded-[7px] outline-none focus:border-[#171717] disabled:opacity-50"
              >
                <option value="">Tanpa booking</option>
                {bookings.map((b) => <option key={b.id} value={b.id}>{b.time} · {b.name} · {b.product} · {b.people} orang</option>)}
              </select>
              {booking && (
                <div className="text-[11px] text-[#666] mt-1.5 tabular-nums">
                  Harga {rupiah(booking.total)} · Dibayar {rupiah(booking.paid)} · Sisa {rupiah(Math.max(0, booking.total - booking.paid))}
                </div>
              )}
              {booking?.notes.map((n) => <div key={n} className="text-[11px] text-[#92400e] mt-1.5">{n}</div>)}
            </div>
          )}

          {/* Nama customer: wajib, dipakai sebagai nama folder (Google Drive & Hasil Booth) */}
          <div className={`p-3 rounded-[9px] border ${nameTouched && !nameReady ? "bg-[#fef2f2] border-[#fca5a5]" : "bg-[#fafafa] border-[#e8e8e8]"}`}>
            <label htmlFor="import-customer-name" className="block text-[13px] font-medium text-[#171717]">
              Nama customer <span className="text-[#b91c1c]">*</span>
            </label>
            <div className="text-[11px] text-[#888] mt-0.5">Dipakai sebagai nama folder softcopy di Google Drive dan folder hasil cetak, misalnya "Dewi 14.32".</div>
            <input
              id="import-customer-name"
              type="text"
              value={customerName}
              maxLength={40}
              disabled={importing}
              onChange={(e) => setCustomerName(e.target.value)}
              onBlur={() => setNameTouched(true)}
              placeholder="Contoh: Dewi"
              autoComplete="off"
              className="mt-2 w-full px-3 py-2 text-[13px] bg-white border border-[#e5e5e5] rounded-[7px] outline-none focus:border-[#171717] placeholder:text-[#aaa] disabled:opacity-50"
            />
            {nameTouched && !nameReady && (
              <div className="text-[11px] text-[#b91c1c] mt-1.5">Isi nama customer dulu sebelum import foto.</div>
            )}
          </div>

          {/* Kirim ke booth (only on the cashier computer = print hub, with booths connected) */}
          {hubRole === "hub" && targets.length > 0 && (
            <div className="p-3 bg-[#fafafa] rounded-[9px] border border-[#e8e8e8] space-y-2.5">
              <div>
                <div className="text-[13px] font-medium text-[#171717]">Masukkan foto ke</div>
                <div className="text-[11px] text-[#888] mt-0.5">Pilih booth: foto diperiksa di sini lalu dikirim lewat jaringan ke galeri booth itu.</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {[{ id: "", name: "Komputer ini", online: true, reachable: true, busy: false, screen: null } as SendTarget, ...targets].map((t) => {
                  const active = t.id === targetId;
                  const outdated = t.id !== "" && t.canReceive === false;
                  const disabled = importing || (t.id !== "" && (!t.online || !t.reachable || outdated));
                  return (
                    <button
                      key={t.id || "self"}
                      type="button"
                      disabled={disabled}
                      onClick={() => setTargetId(t.id)}
                      title={outdated ? `Aplikasi di booth ini masih versi lama${t.appVersion ? ` (${t.appVersion})` : ""}. Perbarui ke 1.0.14 atau lebih baru agar bisa menerima foto dari kasir.` : undefined}
                      className={`px-3 py-1.5 rounded-[7px] border text-[12px] text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${active ? "bg-[#171717] border-[#171717] text-white" : "bg-white border-[#e5e5e5] text-[#333] hover:border-[#bbb]"}`}
                    >
                      <span className="font-medium">{t.name}</span>
                      {t.id !== "" && (
                        <span className={`block text-[10.5px] ${active ? "text-white/75" : outdated ? "text-[#b91c1c]" : t.busy ? "text-[#b45309]" : "text-[#888]"}`}>
                          {!t.online ? "Offline" : outdated ? "Perlu update" : !t.reachable ? "Alamat belum diketahui" : t.busy ? `Dipakai pelanggan · ${t.screen || "sesi"}` : "Siap"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {busyPrompt && (
                <div className="p-3 rounded-[8px] border border-[#fcd34d] bg-[#fffbeb] text-[12px] text-[#92400e] space-y-2">
                  <div>{busyPrompt.message}</div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setBusyPrompt(null)} className="px-3 py-1.5 rounded-[6px] border border-[#e5e5e5] bg-white text-[#555] cursor-pointer">Batal</button>
                    <button
                      type="button"
                      onClick={() => (activeTab === "dragdrop" ? handleUploadDraggedFiles(true) : handleExecuteImport(true))}
                      className="px-3 py-1.5 rounded-[6px] bg-[#b45309] text-white font-medium cursor-pointer"
                    >
                      Kirim tetap
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Option: Clear Existing Photos */}
          <div className="flex items-center justify-between p-3 bg-[#fafafa] rounded-[9px] border border-[#e8e8e8]">
            <div>
              <div className="text-[13px] font-medium text-[#171717]">
                Kosongkan Foto Kamera Sesi Sebelumnya
              </div>
              <div className="text-[11px] text-[#888] mt-0.5">
                {activeTab === "auto" ? "Galeri diganti setelah foto lolos pemeriksaan; galeri lama disimpan sebagai cadangan." : "Galeri diganti setelah unggahan lolos pemeriksaan; galeri lama disimpan sebagai cadangan."}
              </div>
            </div>
            <input
              type="checkbox"
              checked={clearExisting}
              onChange={(e) => setClearExisting(e.target.checked)}
              className="w-4 h-4 rounded text-[#171717] border-[#d4d4d8] focus:ring-0 cursor-pointer accent-[#171717]"
            />
          </div>
            </>
          )}
        </div>

        {/* Footer Actions (Clean Amara Style, NO ICONS on Action Button) */}
        {!importSuccessData && (
          <div className="px-6 py-4 border-t border-[#e8e8e8] bg-white flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleOpenFolderExplorer}
            className="text-[12px] font-medium text-[#777] hover:text-[#171717] flex items-center gap-1.5 underline underline-offset-2 cursor-pointer self-start sm:self-auto"
            title="Buka folder foto galeri komputer ini (Explorer di Windows, Finder di Mac) jika ingin menyalin manual"
          >
            <FolderOpen size={13} className="text-[#888]" />
            <span>Buka Folder Foto (Manual)</span>
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={importing} onClick={onClose}
              className="px-4 py-2 text-[12px] font-medium text-[#666] hover:text-[#171717] bg-white border border-[#e5e5e5] rounded-[7px] hover:bg-[#fafafa] transition-colors cursor-pointer"
            >
              Tutup
            </button>

            {activeTab === "dragdrop" ? (
              <button
                type="button"
                onClick={() => handleUploadDraggedFiles()}
                disabled={importing || draggedFiles.length === 0 || !nameReady}
                title={!nameReady ? "Isi nama customer dulu" : undefined}
                className="inline-flex items-center justify-center px-4.5 py-2 bg-[#171717] hover:bg-[#333] text-white rounded-[7px] text-[12px] font-medium transition-all cursor-pointer shadow-2xs disabled:opacity-40"
              >
                {importing ? (
                  <span>{target && uploadPercent >= 100 ? `Mengirim ke ${target.name}...` : `Mengunggah ${uploadPercent}%...`}</span>
                ) : (
                  <span>
                    {target ? `Kirim ke ${target.name}` : "Upload ke Kiosk"}{" "}
                    {draggedFiles.length > 0 ? `(${draggedFiles.length} Foto)` : ""}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleExecuteImport()}
                disabled={
                  importing ||
                  scanning ||
                  !scanResult?.success ||
                  selectedPhotos.length === 0 ||
                  !nameReady
                }
                title={!nameReady ? "Isi nama customer dulu" : undefined}
                className="inline-flex items-center justify-center px-4.5 py-2 bg-[#171717] hover:bg-[#333] text-white rounded-[7px] text-[12px] font-medium transition-all cursor-pointer shadow-2xs disabled:opacity-40"
              >
                {importing ? (
                  <span>{target ? `Mengirim ke ${target.name}...` : "Menyalin ke Kiosk..."}</span>
                ) : confirmImported ? (
                  <span>Tetap Import ({selectedPhotos.length} Foto)</span>
                ) : (
                  <span>
                    {target ? `Kirim ke ${target.name}` : "Import ke Kiosk"}{" "}
                    {selectedPhotos.length ? `(${selectedPhotos.length} Foto)` : ""}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
