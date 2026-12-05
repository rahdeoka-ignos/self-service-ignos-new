import { BrutalistButton } from "../BrutalistButton";
import { ARRANGE_TOUR_STEPS } from "./arrangeTourSteps.js";

/**
 * Shown before the Susun Foto tour (ArrangeTour): tells the customer there is a short guide and
 * lets them start it or skip it.
 */
export function ArrangeTourIntro({ onStart, onSkip }: { onStart: () => void; onSkip: () => void }) {
  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/70 p-6">
      <div
        data-kiosk-ui="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="arrange-tour-intro-title"
        className="w-full max-w-xl rounded-2xl border-4 border-black bg-white p-10 text-center shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]"
      >
        <div
          data-kiosk-ui="icon"
          aria-hidden="true"
          className="mx-auto mb-6 flex h-24 w-24 items-center justify-center rounded-full border-4 border-black bg-yellow-300 text-5xl"
        >
          🖼️
        </div>
        <h2 id="arrange-tour-intro-title" className="woset-panel-title mb-3 text-4xl font-bold leading-tight">
          Mau dipandu menyusun foto?
        </h2>
        <p className="mb-8 text-xl leading-relaxed text-gray-600">
          Ada tutorial singkat ({ARRANGE_TOUR_STEPS.length} langkah) yang menunjukkan cara memilih foto,
          mengatur posisinya, sampai siap dicetak. Kamu tinggal ikuti petunjuknya di layar.
        </p>
        <div className="flex flex-col gap-4">
          <BrutalistButton onClick={onStart} className="w-full text-2xl">
            Mulai tutorial →
          </BrutalistButton>
          <BrutalistButton variant="outline" size="md" onClick={onSkip} className="w-full">
            Lewati, saya sudah bisa
          </BrutalistButton>
        </div>
      </div>
    </div>
  );
}
