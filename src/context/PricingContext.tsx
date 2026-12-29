import { apiFetch as fetch } from "../utils/api";
import React, { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_PRICING, PricingConfig } from "../types/pricing";

export interface SavePricingResult {
  success: boolean;
  serverSynced: boolean;
  error?: string;
  pricing?: PricingConfig;
}

interface PricingContextType {
  /** Prices this computer charges (its branch's prices on top of the base prices). */
  pricing: PricingConfig;
  setPricing: React.Dispatch<React.SetStateAction<PricingConfig>>;
  /** Saves the whole pricing document (Admin → Harga & Paket). */
  savePricing: (doc: PricingConfig) => Promise<SavePricingResult>;
  /** The whole pricing document: base prices + branchPrices (Admin → Harga & Paket). */
  fetchPricingDocument: () => Promise<PricingConfig>;
  resetPricing: () => Promise<boolean>;
  refreshPricing: () => Promise<void>;
  formatPrice: (amount: number) => string;
  loading: boolean;
  saving: boolean;
}

const API = "http://localhost:5000";
const LOCAL_STORAGE_KEY = "ignos_pricing_config";

/** What an add-on shows the customer: the studio's own file from the owner panel, or the built-in one. */
export function addonImage(pricing: PricingConfig, image?: string): string {
  const own = image && pricing?.addonMedia?.[image.trim().replace(/^\/addons\//, "")];
  return own ? `${API}${own}` : image || "";
}

const PricingContext = createContext<PricingContextType | undefined>(undefined);

export function PricingProvider({ children }: { children: React.ReactNode }) {
  const [pricing, setPricing] = useState<PricingConfig>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_PRICING, ...JSON.parse(saved) };
      }
    } catch {}
    return DEFAULT_PRICING;
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchPricing = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/api/pricing`);
      if (res.ok) {
        const data: PricingConfig = await res.json();
        setPricing(data);
        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
        } catch {}
      }
    } catch {
      // Fallback is already initialized in useState
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPricing();
  }, []);

  // Saves the whole pricing document (base prices + branchPrices, from fetchPricingDocument), then
  // reloads the prices this computer charges.
  const savePricing = async (doc: PricingConfig): Promise<SavePricingResult> => {
    try {
      setSaving(true);
      const { activeBranch: _activeBranch, addonMedia: _addonMedia, needsPrices: _needsPrices, ...body } = doc;
      const res = await fetch(`${API}/api/pricing`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { success: false, serverSynced: false, error: data.error || `Server menjawab HTTP ${res.status}.` };
      await fetchPricing();
      return { success: true, serverSynced: true, pricing: data.pricing };
    } catch (err) {
      return { success: false, serverSynced: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      setSaving(false);
    }
  };

  const fetchPricingDocument = async (): Promise<PricingConfig> => {
    const res = await fetch(`${API}/api/pricing?base=1`);
    if (!res.ok) throw new Error(`Harga tidak dapat dimuat (HTTP ${res.status}).`);
    return { ...DEFAULT_PRICING, ...(await res.json()) };
  };

  const resetPricing = async (): Promise<boolean> => {
    try {
      setSaving(true);
      const res = await fetch(`${API}/api/pricing/reset`, { method: "POST" });
      await fetchPricing();
      return res.ok;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  };

  const formatPrice = (amount: number): string => {
    try {
      return new Intl.NumberFormat("id-ID", {
        style: "currency",
        currency: pricing.currency || "IDR",
        maximumFractionDigits: 0,
      }).format(amount);
    } catch {
      return `Rp ${Number(amount).toLocaleString("id-ID")}`;
    }
  };

  return (
    <PricingContext.Provider
      value={{
        pricing,
        setPricing,
        savePricing,
        resetPricing,
        fetchPricingDocument,
        refreshPricing: fetchPricing,
        formatPrice,
        loading,
        saving,
      }}
    >
      {children}
    </PricingContext.Provider>
  );
}

export function usePricing() {
  const context = useContext(PricingContext);
  if (!context) {
    throw new Error("usePricing must be used within a PricingProvider");
  }
  return context;
}
