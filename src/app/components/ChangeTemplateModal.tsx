import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch as fetch } from "../../utils/api";
import { BrutalistCard } from "./BrutalistCard";
import { BrutalistButton } from "./BrutalistButton";
import { ImageWithFallback } from "./figma/ImageWithFallback";
import type { TemplateCategory, TemplateEntry, TemplatesData } from "../../types/template";
import { toArrangeTemplate } from "../../utils/arrangeSlots.js";
import { useKioskTheme } from "../../context/KioskThemeContext";
import { isIllustratedPack } from "../../utils/illustratedTheme";

type Props = {
  /** "Cetak 2", "Bonus 1": the print being changed. */
  label: string;
  /** Background of the template the print uses now, to mark it in the list. */
  currentBackground?: string;
  onPick: (entry: TemplateEntry) => void;
  onCancel: () => void;
};

/**
 * Pick another template for one print on the Susun Foto screen, without going back to the
 * template page (which starts every print over).
 */
export function ChangeTemplateModal({ label, currentBackground, onPick, onCancel }: Props) {
  const { t } = useTranslation();
  const { theme } = useKioskTheme();
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [templates, setTemplates] = useState<Record<string, TemplateEntry[]>>({});
  const [category, setCategory] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const isCurrent = (entry: TemplateEntry) => toArrangeTemplate(entry).background === currentBackground;

  useEffect(() => {
    let alive = true;
    fetch("http://localhost:5000/api/templates")
      .then((res) => res.json())
      .then((data: TemplatesData) => {
        if (!alive) return;
        setCategories(data.categories);
        setTemplates(data.templates);
        // Open on the category of the template in use.
        const own = data.categories.find((c) => data.templates[c.id]?.some(isCurrent));
        setCategory((own ?? data.categories[0])?.id ?? null);
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = (category && templates[category]) || [];
  // Same text colour rule as the template page: a selected card is dark unless the theme is illustrated.
  const textOn = (selected: boolean) => (selected && !isIllustratedPack(theme.assetPack) ? "text-white" : "text-black");

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-8">
      <div data-kiosk-ui="dialog" className="bg-white p-8 rounded-xl border-4 border-black max-w-6xl w-full h-[85dvh] flex flex-col">
        <h2 className="text-4xl font-bold text-center">{t("photoArrange.changeTemplate.title", { label })}</h2>
        <p className="text-xl text-gray-600 text-center mt-2 mb-6">{t("photoArrange.changeTemplate.subtitle")}</p>

        <div className="flex gap-3 overflow-x-auto pb-3 shrink-0">
          {categories.map((c) => (
            <button
              key={c.id}
              data-kiosk-ui="control"
              data-kiosk-selected={c.id === category}
              onClick={() => setCategory(c.id)}
              className={`px-5 py-3 text-xl font-bold whitespace-nowrap border-4 border-black rounded-lg cursor-pointer ${
                c.id === category ? "bg-black text-white" : "bg-white text-black hover:bg-gray-100"
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto mt-4 pr-2">
          {loading ? (
            <p className="text-2xl text-center text-gray-500 mt-16">{t("photoArrange.changeTemplate.loading")}</p>
          ) : (
            <div className="grid grid-cols-4 gap-6 p-1">
              {list.map((entry) => {
                const current = isCurrent(entry);
                return (
                  <BrutalistCard
                    data-kiosk-ui="surface"
                    key={entry.id}
                    interactive
                    selected={current}
                    onClick={() => (current ? onCancel() : onPick(entry))}
                    className="p-4 cursor-pointer relative transition-none! hover:!translate-x-0 hover:!translate-y-0 active:!translate-x-0 active:!translate-y-0"
                  >
                    <div data-kiosk-ui="surface" className="aspect-4/6 bg-gray-200 rounded-lg mb-3 border-4 border-black overflow-hidden">
                      <ImageWithFallback src={entry.previewTemplate} alt={entry.name} className="w-full h-full object-cover" />
                    </div>
                    <p className={`text-lg font-bold text-center ${textOn(current)}`}>{entry.name}</p>
                    {current && (
                      <p className={`text-base font-black text-center mt-1 ${textOn(current)}`}>
                        ✓ {t("photoArrange.changeTemplate.current")}
                      </p>
                    )}
                  </BrutalistCard>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-center shrink-0">
          <BrutalistButton variant="outline" className="w-80" onClick={onCancel}>
            {t("photoArrange.changeTemplate.cancel")}
          </BrutalistButton>
        </div>
      </div>
    </div>
  );
}
