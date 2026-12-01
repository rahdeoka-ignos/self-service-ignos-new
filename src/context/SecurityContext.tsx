import { apiFetch as fetch } from "../utils/api";
import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { PinStatusResponse, VerifyPinResponse, ChangePinResponse } from "../types/security";

export type AdminRole = "owner" | "staff";

interface SecurityContextType {
  isAuthenticated: boolean;
  /** "staff" sees only the operational menus (src/utils/adminAccess.js); null when locked. */
  role: AdminRole | null;
  isOwner: boolean;
  isDefaultPin: boolean;
  loading: boolean;
  pinModalOpen: boolean;
  targetAdminPath: string;
  openPinModal: (targetPath?: string) => void;
  closePinModal: () => void;
  verifyPin: (pin: string) => Promise<VerifyPinResponse>;
  changePin: (currentPin: string, newPin: string) => Promise<ChangePinResponse>;
  getStaffPinStatus: () => Promise<{ hasStaffPin: boolean; updatedAt: string | null } | null>;
  saveStaffPin: (currentPin: string, newPin: string | null) => Promise<ChangePinResponse>;
  logout: () => void;
  refreshPinStatus: () => Promise<void>;
}

const API = "http://localhost:5000";
const AUTH_TOKEN_KEY = "ignos_admin_session_token";
const AUTH_TIME_KEY = "ignos_admin_session_timestamp";

const SecurityContext = createContext<SecurityContextType | undefined>(undefined);

export function SecurityProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [role, setRole] = useState<AdminRole | null>(null);

  const [isDefaultPin, setIsDefaultPin] = useState(true);
  const [loading, setLoading] = useState(true);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [targetAdminPath, setTargetAdminPath] = useState("/admin");

  const refreshPinStatus = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/api/security/pin-status`);
      if (res.ok) {
        const data: PinStatusResponse = await res.json();
        setIsDefaultPin(data.isDefaultPin);
      }
    } catch (err) {
      console.warn("Gagal mengambil status PIN keamanan:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshPinStatus();
    const expire = () => {
      setIsAuthenticated(false);
      setRole(null);
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      sessionStorage.removeItem(AUTH_TIME_KEY);
    };
    const validate = async () => {
      try {
        const res = await fetch(`${API}/api/security/session`);
        const data = res.ok ? await res.json().catch(() => ({})) : null;
        setIsAuthenticated(res.ok);
        setRole(res.ok ? (data?.role === "staff" ? "staff" : "owner") : null);
      } catch { expire(); }
    };
    validate();
    const interval = setInterval(validate, 30000);
    window.addEventListener("ignos-auth-expired", expire);
    return () => { clearInterval(interval); window.removeEventListener("ignos-auth-expired", expire); };
  }, [refreshPinStatus]);

  const verifyPin = async (pin: string): Promise<VerifyPinResponse> => {
    try {
      const res = await fetch(`${API}/api/security/verify-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data: VerifyPinResponse = await res.json();

      if (res.ok && data.success) {
        setIsAuthenticated(true);
        setRole(data.role === "staff" ? "staff" : "owner");
        if (data.isDefaultPin !== undefined) {
          setIsDefaultPin(data.isDefaultPin);
        }
        try {
          if (data.token) {
            sessionStorage.setItem(AUTH_TOKEN_KEY, data.token);
          }
          sessionStorage.setItem(AUTH_TIME_KEY, String(Date.now()));
        } catch {}
      }

      return data;
    } catch (err: any) {
      return {
        success: false,
        message: err.message || "Gagal menghubungi server keamanan.",
      };
    }
  };

  const changePin = async (
    currentPin: string,
    newPin: string
  ): Promise<ChangePinResponse> => {
    try {
      const res = await fetch(`${API}/api/security/change-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPin, newPin }),
      });
      const data: ChangePinResponse = await res.json();
      if (res.ok && data.success) {
        setIsDefaultPin(false);
        logout();
      }
      return data;
    } catch (err: any) {
      return {
        success: false,
        message: err.message || "Gagal memperbarui PIN.",
      };
    }
  };

  const getStaffPinStatus = async () => {
    try {
      const res = await fetch(`${API}/api/security/staff-pin`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  };

  /** Sets or changes the staff PIN; `newPin` null removes it. Needs the owner's current PIN. */
  const saveStaffPin = async (currentPin: string, newPin: string | null): Promise<ChangePinResponse> => {
    try {
      const res = await fetch(`${API}/api/security/staff-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newPin === null ? { currentPin, remove: true } : { currentPin, newPin }),
      });
      const data = await res.json().catch(() => ({}));
      return { success: Boolean(res.ok && data.success), message: data.message || data.error || "Gagal menyimpan PIN staf." };
    } catch (err: any) {
      return { success: false, message: err.message || "Gagal menyimpan PIN staf." };
    }
  };

  const logout = () => {
    void fetch(`${API}/api/security/logout`, { method: "POST" }).catch(() => {});
    setIsAuthenticated(false);
    setRole(null);
    try {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      sessionStorage.removeItem(AUTH_TIME_KEY);
    } catch {}
  };

  const openPinModal = (targetPath: string = "/admin") => {
    setTargetAdminPath(targetPath);
    setPinModalOpen(true);
  };

  const closePinModal = () => {
    setPinModalOpen(false);
  };

  return (
    <SecurityContext.Provider
      value={{
        isAuthenticated,
        role,
        isOwner: isAuthenticated && role !== "staff",
        isDefaultPin,
        loading,
        pinModalOpen,
        targetAdminPath,
        openPinModal,
        closePinModal,
        verifyPin,
        changePin,
        getStaffPinStatus,
        saveStaffPin,
        logout,
        refreshPinStatus,
      }}
    >
      {children}
    </SecurityContext.Provider>
  );
}

export function useSecurity() {
  const context = useContext(SecurityContext);
  if (!context) {
    throw new Error("useSecurity must be used within a SecurityProvider");
  }
  return context;
}
