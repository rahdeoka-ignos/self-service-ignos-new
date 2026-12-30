// Buka & tutup kasir (backend/till.js).
import { apiFetch } from "./api";

const API = "http://localhost:5000";

export interface TillMove { id: string; kind: "in" | "out"; amount: number; reason: string; by: string; at: string }
export interface TillShift { id: string; at: string; by: string; booth: string | null; amount: number; moves: TillMove[] }
export interface Till {
  /** False: switched off, payments are not taken here, or the owner server has no drawer yet. */
  enabled: boolean;
  shift: TillShift | null;
  last: { at: string; by: string; left: number } | null;
  /** Still open after closing time ("today"), or since another day ("earlier"). */
  late: "today" | "earlier" | null;
  /** Events the owner server has not received yet. */
  waiting: number;
  /** Staff names used on this computer, newest first. */
  names: string[];
  /** Something staff did without internet that the server could not use. */
  notice: string | null;
}
export interface TillTotals { opening: number; sales: number; in: number; out: number; expected: number }
/** `hidden`: opened with the staff PIN, so the difference goes to the owner only. `totals` null: no connection, it comes later. `late`: a cash payment is not in the booking web yet. */
export interface TillCheck { totals: TillTotals | null; hidden?: boolean; late: boolean }

export type TillAction = "open" | "move" | "check" | "close" | "dismiss";

export async function tillRequest<T = Till>(action?: TillAction, body: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`${API}/api/till${action ? `/${action}` : ""}`, action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  } catch {
    throw new Error("Server kiosk tidak menjawab. Coba lagi.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error || `Server kiosk menjawab HTTP ${res.status}.`);
  return data;
}

/** "09.02", or "28 Des 21.05" when it was not today. */
export function tillTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ${time}`;
}

export const lateLabel = (late: "today" | "earlier") => (late === "today" ? "Sudah jam tutup, kasir belum ditutup" : "Kasir hari sebelumnya belum ditutup");
