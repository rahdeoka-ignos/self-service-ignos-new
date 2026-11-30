export type ProductType =
  | "4r"
  | "a4"
  | "keychain-default"
  | "keychain-kotak-plastik"
  | "keychain-kotak-metal"
  | "keychain-oval-metal"
  | "keychain-love-metal"
  | "idcard"
  | "pasfoto"
  | "struk";

export interface PrinterProfile {
  id: string;
  label: string;
  printerName: string;
  appliesTo: ProductType[];
  copies?: number;
  /** macOS borderless cut-off compensation in mm (see backend/printInset.js). */
  printInset?: PrintInset;
  /** Extra CUPS/driver options for macOS, e.g. { EPIJ_Medi: "13" }. */
  cupsOptions?: Record<string, string>;
}

export interface PrintInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrintersData {
  version: number;
  profiles: PrinterProfile[];
}

export interface SystemPrinter {
  name: string;
  isDefault?: boolean;
}

export type PrinterStatusCode =
  | "ready"
  | "printing"
  | "paper_out"
  | "door_open"
  | "paper_jam"
  | "offline"
  | "user_intervention"
  | "error";

export interface PrinterAlertInfo {
  type: "paper_out" | "door_open" | "paper_jam" | "offline" | "user_intervention";
  title: string;
  customerMessage: string;
  adminMessage: string;
  printerName: string;
  profileLabel: string;
  isSimulated?: boolean;
}

export interface PrinterStatusInfo {
  name: string;
  status: string;
  statusCode: PrinterStatusCode;
  isOffline: boolean;
  isPaperOut: boolean;
  isDoorOpen: boolean;
  isPaperJam: boolean;
  isUserIntervention: boolean;
  isPrinting: boolean;
  jobsCount: number;
  /** Queued jobs. Windows (Get-PrintJob): Id, DocumentName, PagesPrinted, TotalPages; CUPS: Id, JobId. */
  jobs: {
    Id?: number;
    JobId?: string;
    Name?: string;
    DocumentName?: string;
    JobStatus?: string;
    Status?: string;
    Document?: string;
    TotalPages?: number;
    PagesPrinted?: number;
    Position?: number;
  }[];
  profiles: { id: string; label: string; appliesTo: ProductType[] }[];
  /** Ink levels reported by the driver (macOS/CUPS); null/absent when the printer reports none. */
  ink?: InkMarker[] | null;
}

export interface InkMarker {
  name: string;
  color: string | null;
  /** 0–100, or null when the printer does not report an exact level. */
  level: number | null;
  someRemaining: boolean;
  lowLevel: number | null;
}

export interface PaperStock {
  sheets: number;
  lowAt: number;
  refilledSheets: number;
  refilledAt: string;
  lastPrintAt?: string;
}

export interface SupplyWarning {
  kind: "paper" | "ink";
  level: "low" | "empty";
  printerName: string;
  label: string;
  message: string;
  profileId?: string;
  sheets?: number;
  percent?: number;
}

/** Admin-only: never shown to customers on the kiosk. */
export interface SuppliesInfo {
  paper: { profileId: string; label: string; printerName: string; stock: PaperStock | null }[];
  warnings: SupplyWarning[];
}

export interface PrinterMonitorResponse {
  success: boolean;
  hasError: boolean;
  alert: PrinterAlertInfo | null;
  printers: PrinterStatusInfo[];
  updatedAt: string;
  /** "hub" when this kiosk prints through the print hub (MacBook). */
  source?: "hub";
  supplies?: SuppliesInfo;
}
