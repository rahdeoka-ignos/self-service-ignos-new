export interface ReceiptBrandingConfig {
  headerTitle: string;
  headerSub: string;
  addressLine1: string;
  addressLine2: string;
  phoneContact: string;
  footerNote: string;
  socialNote: string;
}

export interface WhatsAppBrandingConfig {
  headerGreeting: string;
  introText: string;
  instagramTag: string;
  footerDisclaimer: string;
  expiryDays: number;
}

export interface WatermarkBrandingConfig {
  enabled: boolean;
  text: string;
  position: "bottom-left" | "bottom-center" | "bottom-right";
  opacity: number;
}

export interface ReviewInviteConfig {
  screen: boolean;
  message: boolean;
  text: string;
}

export interface StudioBrandingConfig {
  studioName: string;
  tagline: string;
  logoUrl: string;
  logoDarkUrl: string;
  address: string;
  phone: string;
  instagram: string;
  tiktok: string;
  website: string;
  /** Google review link: QR on the bonus screen and the invitation after a session; a branch may set its own (Cabang). */
  reviewUrl?: string;
  /** Invitation after a session (backend/reviewInvite.js). */
  reviewInvite?: ReviewInviteConfig;
  receipt: ReceiptBrandingConfig;
  whatsapp: WhatsAppBrandingConfig;
  watermark: WatermarkBrandingConfig;
  lastUpdated?: string;
}

export const DEFAULT_BRANDING: StudioBrandingConfig = {
  studioName: "NAMA STUDIO",
  tagline: "Self-Service Photobooth Station",
  logoUrl: "",
  logoDarkUrl: "",
  address: "",
  phone: "",
  instagram: "",
  tiktok: "",
  website: "",
  reviewUrl: "",
  reviewInvite: { screen: false, message: false, text: "" },
  receipt: {
    headerTitle: "NAMA STUDIO",
    headerSub: "Self-Service Photobooth Station",
    addressLine1: "",
    addressLine2: "",
    phoneContact: "",
    footerNote: "Terima kasih telah berfoto bersama kami!",
    socialNote: "",
  },
  whatsapp: {
    headerGreeting: "Halo Kakak {customerName}",
    introText: "Berikut kami kirimkan link Google Drive softcopy foto hari ini, silahkan dicek ya kak.",
    instagramTag: "",
    footerDisclaimer:
      "Mohon segera disimpan dikarenakan link akan expired dalam waktu 7 hari. Terima kasih kak, ditunggu kedatangannya yang selanjutnya!",
    expiryDays: 7,
  },
  watermark: {
    enabled: false,
    text: "",
    position: "bottom-right",
    opacity: 0.6,
  },
};
