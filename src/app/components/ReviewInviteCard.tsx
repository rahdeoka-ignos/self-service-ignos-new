import { useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useBranding } from "../../context/BrandingContext";
import { reviewInviteAt } from "../../../backend/reviewInvite.js";

/** Last page: the owner's invitation to write a Google review. Smaller than the softcopy QR, which comes first. */
export function ReviewInviteCard() {
  const { effectiveBranding, refreshEffectiveBranding } = useBranding();
  useEffect(() => {
    void refreshEffectiveBranding(); // the owner may have changed it since this app started
  }, []);
  const invite = reviewInviteAt(effectiveBranding, "screen");
  if (!invite) return null;
  return (
    <section data-kiosk-ui="surface" aria-label="Ulasan Google" className="flex w-full items-center gap-6 rounded-3xl border-4 border-black bg-white px-8 py-5 [@media(max-height:950px)]:py-3 text-left text-black shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
      <div data-kiosk-ui="media" className="shrink-0 rounded-2xl border-4 border-black bg-white p-2">
        <QRCodeSVG value={invite.url} size={110} level="M" className="[@media(max-height:950px)]:size-[90px]" />
      </div>
      <div className="min-w-0">
        <h2 className="text-xl font-black leading-tight">Ulasan Google</h2>
        <p className="mt-1 text-base font-semibold text-gray-600 [overflow-wrap:anywhere]">{invite.text}</p>
      </div>
    </section>
  );
}
