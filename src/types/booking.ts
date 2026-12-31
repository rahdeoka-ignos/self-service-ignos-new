/** One booking of today from the booking web (backend/webBooking.js cleanBooking). */
export interface WebBooking {
  id: number;
  /** "10.00" */
  time: string;
  name: string;
  service: string;
  product: string;
  room: string;
  /** Service on the home screen this package belongs to, when the kiosk sells it. */
  kioskService: string | null;
  kind: "photo" | "pasfoto";
  people: number;
  /** People the booked price covers. */
  counted: number;
  maxPeople: number;
  personPrice: number;
  total: number;
  paid: number;
  items: BillItem[];
  sheets: number;
  sheetPrice: number;
  notes: string[];
  /** The deposit is unclear: only Kasir web can make this receipt. */
  webOnly: boolean;
  /** Its photos are at a booth already, or the session is finished there. */
  at?: { booth: string; state: "waiting" | "used" | "done"; paid: boolean };
}

export interface BillItem {
  name: string;
  qty: number;
  /** Below zero: a member bonus that was taken off. */
  price: number;
  /** The member bonus of this bill, not part of the booking. */
  bonus?: boolean;
}

export type PayMethod = "cash" | "qris" | "transfer";

export interface SessionBill {
  /** An addition to a finished session. */
  extraOf?: { id: string; time: string };
  booking: { id: number; time: string; name: string; product: string; total: number; notes: string[] } | null;
  /** The package; `extras` is everything on top of it. */
  items: BillItem[];
  extras: BillItem[];
  total: number;
  /** Paid with the booking. */
  paid: number;
  due: number;
}

export interface SessionPayment {
  /** local: this studio has no booking web · pending: waits for the internet · sent: the web has the receipt · refused: staff must look · manual: made in Kasir web */
  status: "local" | "pending" | "sent" | "refused" | "manual";
  /** null: nothing was left to pay. */
  method: PayMethod | null;
  amount: number;
  received: number | null;
  change: number;
  paidAt: string;
  number: string;
  error: string | null;
}

/** A payment that was taken back, with the owner's PIN or in Kasir web. */
export interface VoidedPayment {
  number: string;
  method: PayMethod | null;
  amount: number;
  at: string;
  reason: string;
}

/** The member card of a session (booking web, Program member). */
export type SessionMember =
  | { state: "off" | "none" }
  | { state: "ask"; maybe: { code: string; name: string } }
  | { state: "member"; code: string; name: string; visit: number; steps: number; url: string; bonus: { label: string; discount: number; booked: boolean } | null; next: { visit: number; label: string } | null };

/** empty: nothing chosen · waiting: goes with the receipt · saved: the booking web has it · none: this visit is not on a card */
export interface Keepsake { state: "empty" | "waiting" | "saved" | "none" }

export interface BillAnswer {
  success: boolean;
  connected: boolean;
  /** Do staff take the payments of this studio on the kiosk? */
  payHere: boolean;
  bill: SessionBill;
  payment: SessionPayment | null;
  member: SessionMember | null;
  /** Foto kenangan: null when this session has none to choose. An older booth does not know it. */
  keepsake?: Keepsake | null;
  /** An addition whose first session is not paid on this kiosk yet. */
  first?: { id: string; time: string; name: string; due: number };
}

export interface OpenBill extends BillAnswer {
  ticket: string;
  /** Did the web answer just now? Otherwise the last known booking is shown. */
  online: boolean;
  blocked: string | null;
  bookings: { id: number; time: string; name: string; product: string; due: number }[];
}
