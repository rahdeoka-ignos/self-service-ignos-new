import { QRCodeSVG } from "qrcode.react";
import type { SessionMember } from "../../types/booking";

/** Last page: which visit this was, the bonus, and the way to the customer's own card. `keepsake`: staff picks a photo of this visit. */
export function MemberCard({ member, keepsake = false }: { member: Extract<SessionMember, { state: "member" }>; keepsake?: boolean }) {
  const steps = Array.from({ length: Math.min(member.steps, 12) }, (_, i) => i + 1);
  return (
    <section data-kiosk-ui="surface" aria-label="Kartu member" className="flex w-full items-center gap-6 rounded-3xl border-4 border-black bg-white px-8 py-5 [@media(max-height:950px)]:py-3 text-left text-black shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-black leading-tight">Kunjungan ke-{member.visit}</h2>
        <ol aria-hidden="true" className="mt-3 flex flex-wrap gap-2">
          {steps.map((n) => (
            <li key={n} data-kiosk-ui="media" className={`flex size-9 items-center justify-center rounded-full border-2 border-black text-base font-bold ${n <= member.visit ? "bg-black text-white" : "bg-white text-gray-500"}`}>{n}</li>
          ))}
        </ol>
        {member.bonus && <p className="mt-3 text-lg font-black [overflow-wrap:anywhere]">Bonus Anda: {member.bonus.label}</p>}
        {member.next && <p className="mt-1 text-base font-semibold text-gray-600 [overflow-wrap:anywhere]">Kunjungan ke-{member.next.visit}: {member.next.label}</p>}
        {keepsake && <p className="mt-2 text-sm font-medium text-gray-600">Studio menyimpan satu foto tiap kunjungan untuk kejutan akhir tahun.</p>}
      </div>
      <div className="shrink-0 text-center">
        <div data-kiosk-ui="media" className="rounded-2xl border-4 border-black bg-white p-2">
          <QRCodeSVG value={member.url} size={110} level="M" className="[@media(max-height:950px)]:size-[90px]" />
        </div>
        <p className="mt-1 text-sm font-semibold text-gray-600">Kartu member</p>
      </div>
    </section>
  );
}
