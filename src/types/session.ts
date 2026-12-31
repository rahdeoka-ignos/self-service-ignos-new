import type { Keepsake, SessionPayment, VoidedPayment, WebBooking } from "./booking";

export interface SessionItemBreakdown {
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface SessionRecord {
  id: string;
  /** On the cashier computer: the booth that has this session. Without it, this computer. */
  booth?: { id: string; name: string };
  timestamp: string;
  date: string;
  time: string;
  customerName: string;
  customerPhone?: string;
  notes?: string;
  invoiceNumber?: string;
  source?: "cashier" | "kiosk";
  paymentMethod?: "cash" | "qris" | "transfer";
  cashReceived?: number;
  cashChange?: number;
  discount?: number;
  packageName?: string;
  items?: SessionItemBreakdown[];
  peopleCount: number;
  /** Dari shortcut Add-ons di Home: tanpa sesi foto, harga sesi tidak ditagih. */
  addonsOnly?: boolean;
  /** Tambahan customer: the finished session (id, time) this one belongs to. */
  extraOf?: string;
  extraOfTime?: string;
  /** Kiosk sessions: "photo-box", "photo-studio", or a service of the booking web. */
  serviceId?: string;
  /** Layanan dari web booking (Polkadot, Pas Foto, …); kosong untuk Photo Box dan Photo Studio. */
  serviceName?: string;
  coupleMode: boolean;
  joinedBonus: boolean;
  makeStory: boolean;
  softcopyType: "story_free" | "paid" | "none" | "included";
  softcopyCharge: number;
  prints: {
    regular: number;
    bonus: number;
    total: number;
  };
  a4Count: number;
  miscAddons: { name: string; qty: number; price?: number }[];
  basePrice: number;
  totalAddonsPrice: number;
  totalPrice: number;
  /** Booking of the booking web, and the payment staff took for this session on the kiosk. */
  booking?: WebBooking | null;
  payment?: SessionPayment;
  paymentVoids?: VoidedPayment[];
  /** Only when payments are taken on the kiosk: what is still to be paid here (backend/webBooking.js withBills). */
  bill?: { state: "open" | "paid" | "web" | "free"; due: number; paid: number };
  /** Foto kenangan (backend/keepsake.js); null or absent: nothing to choose. */
  keepsake?: Keepsake | null;
  driveFolderName?: string;
  driveWebViewLink?: string;
}

export interface SessionsSummary {
  totalSessions: number;
  totalPeople: number;
  totalOmset: number;
  paymentSummary?: {
    cash: number;
    qris: number;
  };
  totalPrints: {
    regular: number;
    bonus: number;
    total4R: number;
    a4: number;
  };
  softcopy: {
    storyFree: number;
    paid: number;
    paidRevenue: number;
  };
  addonsSummary: { name: string; qty: number; revenue: number }[];
}

export interface SessionsResponse {
  success: boolean;
  date: string;
  summary: SessionsSummary;
  sessions: SessionRecord[];
  allAvailableDates: string[];
}
