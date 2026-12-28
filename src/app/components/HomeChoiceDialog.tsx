import { useEffect } from "react";
import { ChevronRight } from "lucide-react";
import { BrutalistButton } from "./BrutalistButton";

export interface HomeChoice {
  id: string;
  name: string;
  detail?: string;
  price?: string;
}

/** Pilihan di atas layar awal: jenis Photo Box, atau isi menu pojok kiri bawah. */
export function HomeChoiceDialog({ title, choices, onPick, onClose }: {
  title: string;
  choices: HomeChoice[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6" role="dialog" aria-modal="true" aria-labelledby="home-choice" onClick={onClose}>
      <div data-kiosk-ui="dialog" className="flex max-h-[88dvh] w-full max-w-2xl flex-col rounded-xl border-4 border-black bg-white p-8 text-center" onClick={(e) => e.stopPropagation()}>
        <h2 id="home-choice" className="mb-6 text-3xl font-bold">{title}</h2>
        <ul className="mb-6 flex min-h-0 flex-col gap-3 overflow-y-auto">
          {choices.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c.id)} className="flex min-h-[84px] w-full cursor-pointer items-center gap-4 rounded-xl border-2 border-current bg-transparent px-6 py-4 text-left transition-opacity hover:opacity-75">
                <span className="min-w-0 flex-1">
                  <span className="block text-2xl font-bold leading-tight">{c.name}</span>
                  {c.detail && <span className="mt-1 block text-base opacity-70">{c.detail}</span>}
                </span>
                {c.price && <span className="shrink-0 text-2xl font-bold">{c.price}</span>}
                <ChevronRight aria-hidden="true" className="shrink-0" size={26} />
              </button>
            </li>
          ))}
        </ul>
        <BrutalistButton size="sm" variant="outline" className="w-full" onClick={onClose}>Kembali</BrutalistButton>
      </div>
    </div>
  );
}
