import { useEffect, useState } from "react";
import { apiFetch as fetch } from "../../utils/api";
import { notify } from "../../utils/notify";
import { AdminLayout } from "../components/AdminLayout";
import { AdminConfirmModal } from "../components/AdminConfirmModal";
import { AddonMediaControl, AddonMediaList, addonMediaSlot, fetchAddonMedia } from "../components/AddonMediaControl";
import { usePricing } from "../../context/PricingContext";
import { usePageTitle } from "../../hooks/usePageTitle";
import { BranchPriceOverride, BranchSold, PricingConfig, PricingItemList } from "../../types/pricing";

const API = "http://localhost:5000";

type SessionKey = keyof PricingConfig["session"];
type PrintKey = keyof PricingConfig["prints"];
// One price on this page: a session/print field, or the price of an item in one of the lists.
type PricePath = { kind: "session"; key: SessionKey } | { kind: "prints"; key: PrintKey } | { kind: "item"; list: PricingItemList; id: string };
type BranchInfo = { id: string; name: string };

const ITEM_LISTS: PricingItemList[] = ["keychains", "idCards", "addons"];
// Photo Studio's own session rates; a missing one is the same as Photo Box (utils/sessionRates.ts).
const BOX_OF: Partial<Record<SessionKey, SessionKey>> = {
  studioBasePrice: "basePrice",
  studioIncludedPeople: "includedPeople",
  studioExtraPersonPrice: "extraPersonPrice",
};
const isPeople = (p: PricePath) => p.kind === "session" && (p.key === "includedPeople" || p.key === "studioIncludedPeople");

function baseValueOf(doc: PricingConfig, p: PricePath): number {
  if (p.kind === "session") return Number(doc.session?.[p.key] ?? 0);
  if (p.kind === "prints") return Number(doc.prints?.[p.key] ?? 0);
  return Number((doc[p.list] as { id: string; price: number }[]).find((i) => i.id === p.id)?.price ?? 0);
}

function overrideOf(entry: BranchPriceOverride | undefined, p: PricePath): number | undefined {
  if (!entry) return undefined;
  const v = p.kind === "session" ? entry.session?.[p.key] : p.kind === "prints" ? entry.prints?.[p.key] : entry.items?.[p.list]?.[p.id];
  return typeof v === "number" ? v : undefined;
}

function countOverrides(entry: BranchPriceOverride | undefined): number {
  if (!entry) return 0;
  const n = (o: object | undefined) => (o ? Object.keys(o).length : 0);
  return n(entry.session) + n(entry.prints) + ITEM_LISTS.reduce((s, l) => s + n(entry.items?.[l]), 0);
}

/** The document with one branch price set (a number) or removed (undefined → follows the base price). Empty parts are dropped. */
function withOverride(doc: PricingConfig, branchId: string, p: PricePath, value: number | undefined): PricingConfig {
  const all = { ...(doc.branchPrices || {}) };
  const entry: BranchPriceOverride = { ...(all[branchId] || {}) };
  const setIn = <T extends Record<string, number>>(obj: T | undefined, key: string): T | undefined => {
    const next = { ...(obj || {}) } as Record<string, number>;
    if (value === undefined) delete next[key];
    else next[key] = value;
    return Object.keys(next).length ? (next as T) : undefined;
  };
  if (p.kind === "session") entry.session = setIn(entry.session as Record<string, number>, p.key);
  else if (p.kind === "prints") entry.prints = setIn(entry.prints as Record<string, number>, p.key);
  else {
    const items = { ...(entry.items || {}) };
    items[p.list] = setIn(items[p.list], p.id);
    if (!items[p.list]) delete items[p.list];
    entry.items = Object.keys(items).length ? items : undefined;
  }
  (["session", "prints", "items"] as const).forEach((k) => entry[k] === undefined && delete entry[k]);
  if (Object.keys(entry).length) all[branchId] = entry;
  else delete all[branchId];
  const next = { ...doc, branchPrices: all };
  if (!Object.keys(all).length) delete next.branchPrices;
  return next;
}

const countSold = (entry: BranchSold | undefined) => ITEM_LISTS.reduce((s, l) => s + Object.keys(entry?.[l] || {}).length, 0);

/** The document with one item sold or not in one branch only (undefined → follows the base list). Empty parts are dropped. */
function withSold(doc: PricingConfig, branchId: string, list: PricingItemList, id: string, on: boolean | undefined): PricingConfig {
  const part = { ...(doc.branchSold?.[branchId]?.[list] || {}) };
  if (on === undefined) delete part[id];
  else part[id] = on;
  const entry: BranchSold = { ...(doc.branchSold?.[branchId] || {}), [list]: part };
  if (!Object.keys(part).length) delete entry[list];
  const all = { ...(doc.branchSold || {}), [branchId]: entry };
  if (!Object.keys(entry).length) delete all[branchId];
  const next = { ...doc, branchSold: all };
  if (!Object.keys(all).length) delete next.branchSold;
  return next;
}

function withBaseValue(doc: PricingConfig, p: PricePath, value: number | undefined): PricingConfig {
  if (p.kind === "session") {
    const session = { ...doc.session, [p.key]: value };
    if (value === undefined) delete session[p.key];
    return { ...doc, session };
  }
  if (value === undefined) return doc;
  if (p.kind === "prints") return { ...doc, prints: { ...doc.prints, [p.key]: value } };
  return { ...doc, [p.list]: (doc[p.list] as { id: string }[]).map((i) => (i.id === p.id ? { ...i, price: value } : i)) };
}

const inputBase =
  "w-full border focus:border-[var(--admin-focus,#c0d0e7)] outline-none transition-colors font-mono text-[var(--admin-text,#f4f4f5)] disabled:bg-[var(--admin-canvas,#111114)] disabled:text-[var(--admin-muted,#92989d)]";
const borderFor = (special: boolean) => (special ? "border-[#c0d0e7] bg-[#c0d0e7]/[0.06]" : "border-[var(--admin-border,#2a2d2f)]");

export function AdminPricingPage() {
  usePageTitle("Harga & Paket Studio");

  const { savePricing, resetPricing, fetchPricingDocument, formatPrice, saving } = usePricing();

  const [doc, setDoc] = useState<PricingConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  // "" = harga dasar (semua cabang); otherwise the branch whose own prices are edited.
  const [scope, setScope] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [activeTab, setActiveTab] = useState<"session" | "prints" | "addons" | "variants">("session");
  const [saveSuccess, setSaveSuccess] = useState(false);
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

  const loadDoc = async () => {
    try {
      setDoc(await fetchPricingDocument());
      setDirty(false);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  };

  // Preview videos and pictures of the add-ons on this computer (Katalog Add-Ons tab).
  const [addonMedia, setAddonMedia] = useState<AddonMediaList | null>(null);
  useEffect(() => {
    fetchAddonMedia().then(setAddonMedia);
  }, []);

  useEffect(() => {
    loadDoc();
    (async () => {
      try {
        const res = await fetch(`${API}/api/branches`);
        const body = await res.json();
        if (res.ok && body.success) {
          setBranches((body.branches || []).map((b: BranchInfo) => ({ id: b.id, name: b.name })));
          setActiveBranchId(body.activeBranchId || null);
        }
      } catch {
        // No branch list: only the base prices can be edited.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name || id;
  const scopeName = scope ? branchName(scope) : "";
  const scopeEntry = scope ? doc?.branchPrices?.[scope] : undefined;
  const scopeCount = countOverrides(scopeEntry) + countSold(doc?.branchSold?.[scope]);
  // Prices of the booking web's Katalog: locked in the branch; in the base list only when every branch has one (then no kiosk uses the base price).
  const webPrices = doc?.bookingPrices || {};
  const fromWeb = (p: PricePath) =>
    scope ? overrideOf(webPrices[scope], p) !== undefined : branches.length > 0 && branches.every((b) => overrideOf(webPrices[b.id], p) !== undefined);
  const hasWeb = Object.keys(webPrices).length > 0;
  const scopeOwnCount = scopeCount - countOverrides(webPrices[scope]);

  const handleSave = async () => {
    if (!doc) return;
    const result = await savePricing(doc);
    if (result.success) {
      if (result.pricing) setDoc({ ...doc, ...result.pricing, branchPrices: result.pricing.branchPrices, branchSold: result.pricing.branchSold, bookingPrices: result.pricing.bookingPrices });
      setDirty(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      notify.success("Harga & Paket Tersimpan");
    } else {
      notify.error("Gagal Menyimpan Harga", result.error || "Periksa koneksi ke server lalu coba lagi.");
    }
  };

  const handleOpenResetModal = () => {
    if (scope) {
      setModalConfig({
        isOpen: true,
        title: `Samakan ${scopeName} dengan Harga Dasar?`,
        category: "Harga Khusus Cabang",
        description: `${scopeOwnCount} pengaturan khusus ${scopeName} dihapus sehingga cabang ini kembali memakai harga dasar. Perubahan berlaku setelah Anda menekan Simpan Perubahan.`,
        confirmText: "Ya, Samakan",
        cancelText: "Batal",
        variant: "warning",
        onConfirm: () => {
          if (!doc) return;
          const next = { ...doc, branchPrices: { ...(doc.branchPrices || {}) } };
          if (webPrices[scope]) next.branchPrices[scope] = webPrices[scope];
          else delete next.branchPrices[scope];
          if (!Object.keys(next.branchPrices).length) delete next.branchPrices;
          const { [scope]: _dropped, ...sold } = doc.branchSold || {};
          next.branchSold = sold;
          if (!Object.keys(sold).length) delete next.branchSold;
          setDoc(next);
          setDirty(true);
        },
      });
      return;
    }
    setModalConfig({
      isOpen: true,
      title: "Kembalikan ke Harga Default?",
      category: "Konfirmasi Reset Harga",
      description: "Semua pengaturan harga sesi dasar, cetak foto, add-ons, varian produk, dan harga khusus setiap cabang akan dikembalikan ke nilai awal sistem. Tindakan ini tidak dapat dibatalkan.",
      confirmText: "Ya, Reset Bawaan",
      cancelText: "Batal",
      isDangerous: true,
      variant: "danger",
      onConfirm: async () => {
        await resetPricing();
        await loadDoc();
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2500);
        notify.success("Harga Dikembalikan ke Bawaan");
      },
    });
  };

  if (!doc) {
    return (
      <AdminLayout>
        <div className="w-full px-5 pb-8 pt-3 lg:px-[34px]">
          <p className="text-[13px] text-[var(--admin-muted,#92989d)] py-10">{loadError ? `Harga tidak dapat dimuat: ${loadError}` : "Memuat harga…"}</p>
        </div>
      </AdminLayout>
    );
  }

  // ── Price helpers for the current scope ──
  const studioOwnBase = (p: PricePath) => p.kind === "session" && Boolean(BOX_OF[p.key]) && doc.session?.[p.key] !== undefined && doc.session?.[p.key] !== null;
  // A Photo Studio rate the base list does not set is the Photo Box rate (of this branch, in a branch).
  const baseOf = (p: PricePath): number =>
    p.kind === "session" && BOX_OF[p.key] && !studioOwnBase(p) ? valueOf({ kind: "session", key: BOX_OF[p.key]! }) : baseValueOf(doc, p);
  const overrideFor = (p: PricePath) => (scope ? overrideOf(scopeEntry, p) : undefined);
  function valueOf(p: PricePath): number {
    return overrideFor(p) ?? baseOf(p);
  }
  const isSpecial = (p: PricePath) => overrideFor(p) !== undefined;
  const setPrice = (p: PricePath, raw: number) => {
    const value = Math.max(isPeople(p) ? 1 : 0, Math.round(Number(raw) || 0));
    // In a branch, the same price as the base simply follows the base price again.
    setDoc(scope ? withOverride(doc, scope, p, value === baseOf(p) ? undefined : value) : withBaseValue(doc, p, value));
    setDirty(true);
  };
  const followBase = (p: PricePath) => {
    setDoc(withOverride(doc, scope, p, undefined));
    setDirty(true);
  };
  const shown = (p: PricePath) => (isPeople(p) ? `${baseOf(p)} orang` : formatPrice(baseOf(p)));
  /** Base list: a Photo Studio rate goes back to "same as Photo Box". */
  const sameAsBox = (p: PricePath) => {
    setDoc(withBaseValue(doc, p, undefined));
    setDirty(true);
  };

  /** Under each price: in a branch, whether it follows the base price; in the base, which branches charge differently. */
  const webBadge = <span className="rounded-full border border-[var(--admin-border,#2a2d2f)] px-2 py-0.5 font-medium text-[var(--admin-text,#f4f4f5)]">Web booking</span>;
  const hint = (p: PricePath) => {
    if (scope) {
      if (fromWeb(p)) return <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">{webBadge} Diatur di Katalog</p>;
      return isSpecial(p) ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-[1.5]">
          <span className="rounded-full bg-[#c0d0e7] px-2 py-0.5 font-medium text-[#111b23]">Khusus {scopeName}</span>
          <button type="button" onClick={() => followBase(p)} className="text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)] underline-offset-2 hover:text-[var(--admin-text,#f4f4f5)] hover:underline cursor-pointer">
            Ikuti harga dasar ({shown(p)})
          </button>
        </div>
      ) : (
        <p className="mt-1.5 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">Mengikuti harga dasar</p>
      );
    }
    const others = Object.entries(doc.branchPrices || {})
      .map(([id, entry]) => ({ id, value: overrideOf(entry, p) }))
      .filter((o): o is { id: string; value: number } => o.value !== undefined);
    if (!others.length) return null;
    if (fromWeb(p))
      return (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">
          {webBadge} {others.map((o) => `${branchName(o.id)} ${isPeople(p) ? `${o.value} orang` : formatPrice(o.value)}`).join(" · ")}
        </p>
      );
    return (
      <p className="mt-1.5 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">
        Harga khusus: {others.map((o) => `${branchName(o.id)} ${isPeople(p) ? `${o.value} orang` : formatPrice(o.value)}`).join(" · ")}
      </p>
    );
  };
  /** Under a Photo Studio rate in the base list: whether it is its own or the Photo Box one. */
  const studioHint = (p: PricePath) => {
    if (scope || fromWeb(p)) return hint(p);
    return (
      <>
        {studioOwnBase(p) ? (
          <button type="button" onClick={() => sameAsBox(p)} className="mt-1.5 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)] underline-offset-2 hover:text-[var(--admin-text,#f4f4f5)] hover:underline cursor-pointer">
            Samakan dengan Photo Box
          </button>
        ) : (
          <p className="mt-1.5 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">Sama dengan Photo Box</p>
        )}
        {hint(p)}
      </>
    );
  };

  const hintFor = (p: PricePath) => (p.kind === "session" && BOX_OF[p.key] ? studioHint(p) : hint(p));
  const moneyInput = ({ p, step, compact = false, disabled = false, label }: { p: PricePath; step: number; compact?: boolean; disabled?: boolean; label: string }) => (
    <div>
      <div className="relative">
        <span className={`absolute text-[12px] text-[var(--admin-muted,#92989d)] font-medium ${compact ? "left-2.5 top-1.5" : "left-3.5 top-2.5"}`}>Rp</span>
        <input
          type="number"
          min={0}
          step={step}
          aria-label={label}
          value={fromWeb(p) && !scope ? "" : valueOf(p)}
          disabled={disabled || fromWeb(p)}
          onChange={(e) => setPrice(p, Number(e.target.value))}
          className={`${inputBase} ${borderFor(isSpecial(p) && !fromWeb(p))} ${compact ? "rounded-[6px] pl-8 pr-2.5 py-1 text-[12px]" : "rounded-lg pl-10 pr-3.5 py-2 text-[13px]"}`}
        />
      </div>
      {hintFor(p)}
    </div>
  );

  /** Sold here: in a branch its own choice, otherwise that of the base list. */
  const isSold = (list: PricingItemList, item: { id: string; enabled: boolean }) =>
    (scope ? doc.branchSold?.[scope]?.[list]?.[item.id] : undefined) ?? item.enabled;
  const setEnabled = (list: PricingItemList, id: string, enabled: boolean) => {
    const items = doc[list] as { id: string; enabled: boolean }[];
    if (scope) setDoc(withSold(doc, scope, list, id, enabled === items.find((i) => i.id === id)?.enabled ? undefined : enabled));
    else setDoc({ ...doc, [list]: items.map((i) => (i.id === id ? { ...i, enabled } : i)) });
    setDirty(true);
  };
  /** Where this differs from the base list: this branch, or (in the base list) the branches that do it differently. */
  const soldHint = (list: PricingItemList, id: string) => {
    const text = scope
      ? doc.branchSold?.[scope]?.[list]?.[id] === undefined ? "" : `Khusus ${scopeName}`
      : Object.entries(doc.branchSold || {}).filter(([, e]) => e?.[list]?.[id] !== undefined)
          .map(([b, e]) => `${branchName(b)} ${e[list]![id] ? "aktif" : "nonaktif"}`).join(" · ");
    return text ? <p className="mt-1.5 text-[11px] leading-[1.5] text-[var(--admin-muted,#92989d)]">{text}</p> : null;
  };

  const includedOptions = (p: PricePath) => Array.from(new Set([1, 2, 3, 4, valueOf(p)])).sort((a, b) => a - b);
  const includedLabel = (n: number) => ({ 1: "1 Orang (Paket Solo)", 2: "2 Orang (Paket Standar / Couple)", 4: "4 Orang (Paket Grup)" } as Record<number, string>)[n] || `${n} Orang`;

  type SessionRow = { key: SessionKey; title: string; desc: string; step: number };
  const sessionGroups: { title: string; desc: string; rows: SessionRow[] }[] = [
    {
      title: "Photo Box",
      desc: "Customer yang memilih Photo Box di layar awal kiosk.",
      rows: [
        { key: "basePrice", title: "Harga Paket Dasar", desc: "Biaya awal sesi foto sebelum tambahan orang atau cetak ekstra.", step: 5000 },
        { key: "includedPeople", title: "Kuota Pengunjung Termasuk", desc: "Batas jumlah orang yang tercakup dalam harga paket dasar tanpa biaya tambahan.", step: 1 },
        { key: "extraPersonPrice", title: "Biaya Tambahan per Orang", desc: "Tarif yang dikenakan untuk setiap orang tambahan di atas kuota paket dasar.", step: 5000 },
      ],
    },
    {
      title: "Photo Studio",
      desc: "Customer yang memilih Photo Studio. Yang tidak diubah sama dengan Photo Box.",
      rows: [
        { key: "studioBasePrice", title: "Harga Paket Dasar", desc: "Biaya awal sesi Photo Studio sebelum tambahan orang atau cetak ekstra.", step: 5000 },
        { key: "studioIncludedPeople", title: "Kuota Pengunjung Termasuk", desc: "Jumlah orang yang tercakup dalam harga paket dasar Photo Studio.", step: 1 },
        { key: "studioExtraPersonPrice", title: "Biaya Tambahan per Orang", desc: "Tarif setiap orang tambahan di atas kuota Photo Studio.", step: 5000 },
      ],
    },
    {
      title: "Softcopy",
      desc: "Sama untuk Photo Box dan Photo Studio.",
      rows: [
        { key: "softcopyCharge", title: "Biaya Softcopy Google Drive (Tanpa Story IG)", desc: "Dikenakan kepada customer yang memilih tidak mengunggah Story Instagram saat mengklaim link foto.", step: 5000 },
      ],
    },
  ];
  const printRows: { key: PrintKey; title: string; desc: string; step: number }[] = [
    { key: "print4rPrice", title: "Cetak Foto 4R Tambahan", desc: "Ukuran standar 4R (10 × 15 cm) untuk cetak foto atau photo strip ekstra.", step: 2500 },
    { key: "printA4Price", title: "Cetak Foto A4 (10R)", desc: "Ukuran format besar A4 (21 × 29.7 cm) berkualitas tinggi.", step: 5000 },
  ];

  const tabClass = (tab: typeof activeTab) =>
    `rounded-full px-4 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
      activeTab === tab
        ? "bg-[var(--admin-tab,#343638)] font-medium text-[var(--admin-text,#f4f4f5)]"
        : "border-transparent text-[var(--admin-muted,#92989d)] hover:text-[var(--admin-text,#f4f4f5)]"
    }`;
  const scopePill = (active: boolean) =>
    `flex flex-col items-start rounded-2xl border px-4 py-2.5 text-left transition-colors cursor-pointer ${
      active
        ? "border-[#c0d0e7] bg-[#c0d0e7]/[0.08]"
        : "border-[var(--admin-border,#2a2d2f)] hover:bg-[var(--admin-raised,#292b2f)]"
    }`;

  const variantCards = (list: "keychains" | "idCards", fallbackSubtitle: string) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {doc[list].map((k) => (
        <div
          key={k.id}
          className={`border rounded-2xl p-4 space-y-3 transition-all border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] ${isSold(list, k) ? "" : "opacity-50"}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] truncate">{k.name}</span>
            <label className="select-none cursor-pointer">
              <input type="checkbox" aria-label={`${k.name} ${k.subtitle || ""} aktif`} checked={isSold(list, k)} onChange={(e) => setEnabled(list, k.id, e.target.checked)} className="sr-only peer" />
              <div className="w-7 h-4 bg-[var(--admin-tab,#343638)] rounded-full peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--admin-card,#1c1f20)] after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#c0d0e7] relative" />
            </label>
          </div>

          <p className="text-[12px] text-[var(--admin-muted,#92989d)]">{k.subtitle || fallbackSubtitle}</p>
          {soldHint(list, k.id)}

          <div>
            <span className="text-[12px] tracking-[0.06em] text-[var(--admin-muted,#92989d)] uppercase font-medium block mb-1">Harga Satuan</span>
            {moneyInput({ p: { kind: "item", list, id: k.id }, step: 5000, compact: true, disabled: !isSold(list, k), label: `Harga ${k.name} ${k.subtitle || ""}`.trim() })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <AdminLayout>
      <div className="w-full px-5 pb-8 pt-3 lg:px-[34px] space-y-7">
        {/* ── Page Header (Minimal Editorial) ── */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[var(--admin-border,#2a2d2f)]">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">
              PENGATURAN STUDIO & BILLING
            </p>
            <h1 className="text-[28px] sm:text-[30px] font-semibold tracking-[-0.04em] text-[var(--admin-text,#f4f4f5)] leading-[1.25] mt-1.5">
              Harga & Paket Sesi
            </h1>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.8] mt-1 max-w-2xl">
              Atur tarif paket dasar sesi foto, kuota pengunjung, biaya cetak lembaran, serta ketersediaan katalog add-ons untuk Kiosk.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {dirty && !saving && <span className="text-[12px] text-[var(--admin-muted,#92989d)]">Belum disimpan</span>}
            <button
              type="button"
              onClick={handleOpenResetModal}
              disabled={saving || (Boolean(scope) && scopeOwnCount <= 0)}
              className="px-4 py-2 bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] text-[var(--admin-secondary,#c3c7ca)] hover:bg-[var(--admin-raised,#292b2f)] hover:text-[var(--admin-text,#f4f4f5)] rounded-full text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {scope ? "Samakan dengan Harga Dasar" : "Reset Bawaan"}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 bg-[#c0d0e7] text-[#111b23] hover:bg-[#d2def0] rounded-full text-[13px] font-medium transition-colors cursor-pointer  disabled:opacity-50"
            >
              {saveSuccess ? "Tersimpan!" : saving ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </div>

        {/* ── Harga berlaku untuk: dasar atau satu cabang ── */}
        <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-5 sm:p-6 space-y-4">
          <div>
            <p className="text-[12px] tracking-[0.14em] text-[var(--admin-muted,#92989d)] uppercase font-medium">Harga berlaku untuk</p>
            <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1 max-w-3xl">
              {scope
                ? `Harga khusus ${scopeName}. Harga yang diubah di sini hanya berlaku di kiosk cabang ${scopeName}; harga lain tetap mengikuti harga dasar. Isi sama dengan harga dasar untuk kembali mengikutinya.`
                : branches.length
                  ? "Harga dasar dipakai semua cabang. Pilih cabang untuk memberi harga berbeda di cabang itu saja."
                  : "Harga dasar dipakai semua kiosk. Tambah cabang di menu Cabang untuk memberi harga berbeda per cabang."}
            </p>
          </div>
          {hasWeb && (
            <p className="text-[13px] text-[var(--admin-text,#f4f4f5)] leading-[1.7] max-w-3xl">
              Harga berlabel Web booking diubah di Katalog web booking, lalu masuk ke kiosk ini sendiri.
            </p>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={() => setScope("")} className={scopePill(scope === "")} aria-pressed={scope === ""}>
              <span className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)]">Harga dasar</span>
              <span className="text-[11px] text-[var(--admin-muted,#92989d)]">Semua cabang</span>
            </button>
            {branches.map((b) => {
              const count = countOverrides(doc.branchPrices?.[b.id]) + countSold(doc.branchSold?.[b.id]);
              return (
                <button key={b.id} type="button" onClick={() => setScope(b.id)} className={scopePill(scope === b.id)} aria-pressed={scope === b.id}>
                  <span className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)]">
                    {b.name}
                    {b.id === activeBranchId && <span className="ml-1.5 text-[11px] font-normal text-[var(--admin-muted,#92989d)]">· komputer ini</span>}
                  </span>
                  <span className="text-[11px] text-[var(--admin-muted,#92989d)]">{count ? `${count} pengaturan khusus` : "Mengikuti harga dasar"}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Minimal Tabs (No Icons, No Loud Badges) ── */}
        <div className="flex  border-[var(--admin-border,#2a2d2f)] gap-8">
          <button type="button" onClick={() => setActiveTab("session")} className={tabClass("session")}>Sesi Foto Dasar</button>
          <button type="button" onClick={() => setActiveTab("prints")} className={tabClass("prints")}>Cetak Tambahan</button>
          <button type="button" onClick={() => setActiveTab("addons")} className={tabClass("addons")}>Katalog Add-Ons</button>
          {(doc.keychains.length > 0 || doc.idCards.length > 0) && <button type="button" onClick={() => setActiveTab("variants")} className={tabClass("variants")}>Varian Produk</button>}
        </div>

        {/* ── TAB 1: SESI FOTO DASAR ── */}
        {activeTab === "session" && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-8 sm:p-10 space-y-8">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Tarif & Ketentuan Sesi Dasar{scope ? ` · ${scopeName}` : ""}
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">
                Kombinasi tarif ini digunakan mesin Kiosk untuk menghitung total belanja pengunjung secara otomatis.
              </p>
            </div>

            {(scope ? [scope] : Object.keys(webPrices)).filter((id) => webPrices[id]?.services?.length).map((id) => (
              <div key={id} className="space-y-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">Layanan lain{scope ? "" : ` · ${branchName(id)}`}</h3>
                  <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">Dipilih dan diberi harga di web booking, menu Panel &amp; Kiosk.</p>
                </div>
                <ul className="divide-y divide-[var(--admin-border,#2a2d2f)]">
                  {(webPrices[id].services ?? []).map((s) => (
                    <li key={s.id} className="py-3 flex justify-between gap-4 text-[13px]">
                      <span className="text-[var(--admin-text,#f4f4f5)]">{s.name}</span>
                      <span className="text-right text-[var(--admin-muted,#92989d)]">
                        <span className="font-mono text-[var(--admin-text,#f4f4f5)]">{formatPrice(s.basePrice)}</span>
                        {s.kind === "photo" ? ` · ${s.includedPeople} orang, tambah ${formatPrice(s.extraPersonPrice)}/orang` : s.sheets ? ` · ${s.sheets} lembar, tambah ${formatPrice(s.sheetPrice ?? 0)}/lembar` : " · softcopy saja"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {sessionGroups.map((group) => (
            <div key={group.title} className="space-y-2">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--admin-text,#f4f4f5)]">{group.title}</h3>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5">{group.desc}</p>
              </div>
            <div className="divide-y divide-[var(--admin-border,#2a2d2f)]">
              {group.rows.map((row) => {
                const p: PricePath = { kind: "session", key: row.key };
                return (
                  <div key={row.key} className="py-6 first:pt-0 last:pb-0 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                    <div className="md:col-span-7">
                      <label className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] block">{row.title}</label>
                      <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 leading-[1.6]">{row.desc}</p>
                    </div>
                    <div className="md:col-span-5">
                      {isPeople(p) ? (
                        <div>
                          <select
                            aria-label={row.title}
                            value={valueOf(p)}
                            disabled={fromWeb(p)}
                            onChange={(e) => setPrice(p, Number(e.target.value))}
                            className={`w-full border ${borderFor(isSpecial(p) && !fromWeb(p))} disabled:cursor-not-allowed disabled:text-[var(--admin-muted,#92989d)] focus:border-[var(--admin-focus,#c0d0e7)] rounded-lg px-3.5 py-2 text-[13px] text-[var(--admin-text,#f4f4f5)] outline-none transition-colors bg-[var(--admin-canvas,#111114)] cursor-pointer`}
                          >
                            {includedOptions(p).map((n) => (
                              <option key={n} value={n}>{includedLabel(n)}</option>
                            ))}
                          </select>
                          {hintFor(p)}
                        </div>
                      ) : (
                        moneyInput({ p, step: row.step, label: row.title })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
            ))}
          </div>
        )}

        {/* ── TAB 2: CETAK TAMBAHAN ── */}
        {activeTab === "prints" && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-8 sm:p-10 space-y-8">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)]">
              <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                Tarif Cetak Foto Tambahan{scope ? ` · ${scopeName}` : ""}
              </h2>
              <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">
                Tarif per lembar untuk setiap cetakan foto tambahan yang dipilih customer di Kiosk.
              </p>
            </div>

            <div className="divide-y divide-[var(--admin-border,#2a2d2f)]">
              {printRows.map((row) => (
                <div key={row.key} className="py-6 first:pt-0 last:pb-0 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  <div className="md:col-span-7">
                    <label className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)] block">{row.title}</label>
                    <p className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 leading-[1.6]">{row.desc}</p>
                  </div>
                  <div className="md:col-span-5">
                    {moneyInput({ p: { kind: "prints", key: row.key }, step: row.step, label: row.title })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── TAB 3: KATALOG ADD-ONS ── */}
        {activeTab === "addons" && (
          <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-8 sm:p-10 space-y-6">
            <div className="pb-4  border-[var(--admin-border,#2a2d2f)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                  Katalog Add-Ons & Merchandise{scope ? ` · ${scopeName}` : ""}
                </h2>
                <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">
                  {scope
                    ? "Atur harga jual per item dan matikan produk yang tidak dijual di cabang ini."
                    : "Atur harga jual per item dan matikan produk yang tidak tersedia di studio Anda."}
                </p>
                <p className="text-[12px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">
                  Video pratinjau yang diganti di sini hanya untuk komputer ini dan langsung tersimpan. Untuk semua kiosk sekaligus, ganti di panel owner: Harga &amp; Paket → Gambar add-on.
                </p>
              </div>
              <span className="text-[12px] text-[var(--admin-muted,#92989d)] shrink-0 font-normal">
                {doc.addons.filter((a) => isSold("addons", a)).length} dari {doc.addons.length} item aktif
              </span>
            </div>

            <div className="divide-y divide-[var(--admin-border,#2a2d2f)]">
              {doc.addons.map((addon) => (
                <div
                  key={addon.id}
                  className={`py-4.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-opacity ${isSold("addons", addon) ? "opacity-100" : "opacity-40"}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-[var(--admin-text,#f4f4f5)]">{addon.title}</div>
                    <div className="text-[12px] text-[var(--admin-muted,#92989d)] mt-0.5 leading-[1.6]">{addon.description || addon.id}</div>
                    {addonMediaSlot(addon.image) && (
                      <AddonMediaControl
                        slot={addonMediaSlot(addon.image)!}
                        title={addon.title}
                        media={addonMedia}
                        onChange={(slot, file) =>
                          setAddonMedia((m) => (m ? { ...m, files: { ...m.files, [slot]: file } } : m))
                        }
                      />
                    )}
                  </div>

                  <div className="flex items-start gap-6 shrink-0 self-end sm:self-auto">
                    <div className="w-44">
                      {moneyInput({ p: { kind: "item", list: "addons", id: addon.id }, step: 5000, compact: true, disabled: !isSold("addons", addon), label: `Harga ${addon.title}` })}
                    </div>

                    {/* Minimalist Switch Toggle */}
                    <div>
                    <label className="flex items-center gap-2 select-none pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={`${addon.title} aktif`}
                        checked={isSold("addons", addon)}
                        onChange={(e) => setEnabled("addons", addon.id, e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-8 h-4.5 bg-[var(--admin-tab,#343638)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--admin-card,#1c1f20)] after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:bg-[#c0d0e7] relative" />
                      <span className="text-[12px] text-[var(--admin-secondary,#c3c7ca)] w-14">{isSold("addons", addon) ? "Aktif" : "Nonaktif"}</span>
                    </label>
                    {soldHint("addons", addon.id)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── TAB 4: VARIAN GANTUNGAN KUNCI & ID CARD ── */}
        {activeTab === "variants" && (
          <div className="space-y-8">
            {doc.keychains.length > 0 && <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-8 sm:p-10 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                    Varian Gantungan Kunci{scope ? ` · ${scopeName}` : ""}
                  </h3>
                  <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">
                    Atur harga dan tipe frame gantungan kunci yang dapat dipilih pengunjung.
                  </p>
                </div>
                <span className="text-[12px] text-[var(--admin-muted,#92989d)] font-normal">{doc.keychains.filter((k) => isSold("keychains", k)).length} aktif</span>
              </div>
              {variantCards("keychains", "Full Foto")}
            </div>}

            {doc.idCards.length > 0 && <div className="bg-[var(--admin-card,#1c1f20)] border border-[var(--admin-border,#2a2d2f)] rounded-2xl p-8 sm:p-10 space-y-6">
              <div className="pb-4  border-[var(--admin-border,#2a2d2f)] flex items-center justify-between">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--admin-text,#f4f4f5)] tracking-[-0.02em]">
                    Varian ID Card Custom{scope ? ` · ${scopeName}` : ""}
                  </h3>
                  <p className="text-[13px] text-[var(--admin-muted,#92989d)] leading-[1.7] mt-1">Atur harga dan layout orientasi kartu ID custom.</p>
                </div>
                <span className="text-[12px] text-[var(--admin-muted,#92989d)] font-normal">{doc.idCards.filter((c) => isSold("idCards", c)).length} aktif</span>
              </div>
              {variantCards("idCards", "Custom ID Card")}
            </div>}
          </div>
        )}

        {/* ── Standard Admin Confirmation Modal ── */}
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
