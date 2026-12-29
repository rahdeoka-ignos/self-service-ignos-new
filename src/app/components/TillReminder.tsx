import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { lateLabel, tillRequest, tillTime, type Till } from "../../utils/till";

/** Above every admin page except Kasir (which has TillCard): the cash drawer is still open after closing time. */
export function TillReminder({ onOpen }: { onOpen: () => void }) {
  const [till, setTill] = useState<Till | null>(null);
  useEffect(() => {
    const load = () => { tillRequest().then(setTill).catch(() => {}); };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!till?.enabled || !till.shift || !till.late) return null;
  return (
    <div role="status" className="mx-5 mb-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-[var(--admin-border,#2a2d2f)] bg-[var(--admin-card,#1c1f20)] px-4 py-3 text-[13px] lg:mx-[34px]">
      <div className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[#d9a441]" />
        <p className="min-w-0 text-[var(--admin-secondary,#c3c7ca)]"><strong className="font-medium text-[var(--admin-text,#f4f4f5)]">{lateLabel(till.late)}</strong> · dibuka {tillTime(till.shift.at)}, {till.shift.by}</p>
      </div>
      <button type="button" onClick={onOpen} className="shrink-0 text-[13px] font-medium text-[var(--admin-text,#f4f4f5)]">Tutup kasir <ArrowRight size={14} className="inline" aria-hidden="true" /></button>
    </div>
  );
}
