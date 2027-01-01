import { isIllustratedPack } from "../../utils/illustratedTheme";
import { apiFetch as fetch } from "../../utils/api";
import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useNavigate, useLocation } from "react-router";
import { BrutalistCard } from "../components/BrutalistCard";
import { BrutalistButton } from "../components/BrutalistButton";
import { Navigation } from "../components/Navigation";
import { ImageWithFallback } from "../components/figma/ImageWithFallback";
import { useTranslation } from "react-i18next";
import { useCountdownTimer } from "../../hooks/useCountdownTimer";
import { TimerBar } from "../components/TimerBar";
import { TimerExpiredModal } from "../components/TimerExpiredModal";
import type { TemplateCategory, TemplateEntry, TemplatesData } from "../../types/template";
import { preloadGallery } from "../../utils/photoPreloader";
import { toArrangeTemplate } from "../../utils/arrangeSlots.js";

import { useKioskTheme } from "../../context/KioskThemeContext";
import { WosetArtwork } from "../components/WosetArtwork";

/** One chosen template in the right panel of the illustrated themes: nothing overlaps the name. */
function IllustratedChoiceRow({ badge, template, detail, emptyText, onRemove }: {
  badge: ReactNode;
  template?: TemplateEntry;
  detail: string;
  emptyText: string;
  onRemove: () => void;
}) {
  return (
    <div className="flex min-h-[84px] items-center gap-3">
      <div data-kiosk-ui="icon" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-base font-semibold">
        {badge}
      </div>
      {template ? (
        <>
          <ImageWithFallback src={template.previewTemplate} alt="" className="h-[84px] w-14 shrink-0 rounded-md object-cover" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-lg font-semibold leading-tight">{template.name}</p>
            <p className="mt-1 text-sm opacity-70">{detail}</p>
          </div>
          <button data-kiosk-ui="control" data-kiosk-tone="danger" type="button" aria-label={`Hapus ${template.name}`} onClick={onRemove}
            className="flex h-11 w-11 shrink-0 items-center justify-center border">
            <X size={18} />
          </button>
        </>
      ) : (
        <p className="min-w-0 flex-1 text-base opacity-60">{emptyText}</p>
      )}
    </div>
  );
}

export function TemplateSelection() {
  const { theme } = useKioskTheme();
  const illustrated = isIllustratedPack(theme.assetPack);
  const navigate = useNavigate();
  const location = useLocation();
  const peopleCount =
    location.state?.print4rPeopleCount ?? location.state?.peopleCount ?? 1;
  const joinedBonus = location.state?.joinedBonus || false;
  const coupleMode = location.state?.coupleMode ?? false;
  const { t } = useTranslation();
  const timerDuration = location.state?.timerDuration ?? 20 * 60;
  const timer = useCountdownTimer(timerDuration);
  const returnState = location.state?.returnState;
  // Extra 4R prints bought on the add-ons page come here with returnState (the main session).
  // The 20-minute session timer belongs to the main session: it may already have run out, and an
  // expiry here used to drop returnState, turning the add-on into a fake "main" session that lost
  // peopleCount (one Instagram username instead of two) and the add-ons already paid for.
  const isAddonFlow = !!returnState;

  useEffect(() => {
    timer.start();
    preloadGallery(200);
    const interval = setInterval(() => {
      preloadGallery(200);
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  // SESUDAH
  const totalSelections = joinedBonus
    ? coupleMode
      ? 2 // coupleMode + bonus → 1 template utama + 1 bonus
      : peopleCount <= 3
        ? peopleCount * 2
        : peopleCount + 1
    : coupleMode
      ? 1
      : peopleCount;
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [templates, setTemplates] = useState<Record<string, TemplateEntry[]>>({});
  const [loadingTemplates, setLoadingTemplates] = useState(true);

  useEffect(() => {
    fetch("http://localhost:5000/api/templates")
      .then((res) => res.json())
      .then((data: TemplatesData) => {
        setCategories(data.categories);
        setTemplates(data.templates);
      })
      .catch(() => {})
      .finally(() => setLoadingTemplates(false));
  }, []);

  const [selectedCategory, setSelectedCategory] = useState("basic");
  const [userTemplates, setUserTemplates] = useState<{ [key: number]: TemplateEntry }>(
    {},
  );
  const [currentUser, setCurrentUser] = useState(1);
  const comingSoonCategories = [""];
  const isComingSoon = comingSoonCategories.includes(selectedCategory);
  const handleTemplateSelect = (template: any) => {
    if (currentUser <= totalSelections) {
      setUserTemplates({ ...userTemplates, [currentUser]: template });
      if (currentUser < totalSelections) {
        setCurrentUser(currentUser + 1);
      }
    }
  };

  const handleContinue = () => {
    const selectedTemplates = Object.values(userTemplates).map(toArrangeTemplate);

    navigate("/arrange-photos", {
      state: {
        peopleCount,
        joinedBonus,
        coupleMode,
        templates: selectedTemplates,
        returnState,
        // timerDuration,
      },
    });
  };

  const canContinue = Object.keys(userTemplates).length === totalSelections;

  const handleRemoveTemplate = (userNum: number) => {
    const updated = { ...userTemplates };
    delete updated[userNum];

    setUserTemplates(updated);

    if (userNum < currentUser) {
      setCurrentUser(userNum);
    }
  };

  return (
    <>
      {!isAddonFlow && (
        <TimerBar
          minutes={timer.minutes}
          seconds={timer.seconds}
          timeLeft={timer.timeLeft}
        />
      )}
      {timer.isExpired && !isAddonFlow && (
        // Continue with the templates chosen so far (previously none were passed on).
        <TimerExpiredModal onContinue={handleContinue} />
      )}
      <div className="kiosk-screen h-[100dvh] bg-gray-100 flex flex-col overflow-hidden">
        <Navigation currentStep={3} totalSteps={5} />

        <div className="pt-32 pb-8 px-8 flex-1 overflow-hidden">
          <div className="max-w-[1800px] mx-auto h-full flex flex-col">
            <h1 className="woset-stage-heading text-6xl font-bold mb-8 mt-10 text-center">
              {isIllustratedPack(theme.assetPack) && <WosetArtwork scene="frames" className="mr-5 inline-block h-24 w-28 align-middle" />}
              {t("templateSelection.title")}
            </h1>
            <p className="text-2xl text-center mb-8 text-gray-700">
              {t("templateSelection.selectingFor")}{" "}
              <span className="font-bold">{t("templateSelection.user", { current: currentUser, total: totalSelections })}</span>
            </p>

            <div className="woset-template-layout grid grid-cols-12 gap-6 flex-1 overflow-hidden">
              {/* LEFT PANEL - Categories */}
              <div className="col-span-1 space-y-4 overflow-y-auto pr-2">
                <h2 className="text-2xl font-bold mb-4">
                  {t("templateSelection.categories")}
                </h2>
                {categories.map((category) => (
                  <BrutalistCard data-kiosk-ui="surface"
                    key={category.id}
                    interactive
                    selected={selectedCategory === category.id}
                    onClick={() => setSelectedCategory(category.id)}
                    className="p-4 cursor-pointer relative"
                  >
                    <ImageWithFallback data-kiosk-ui="media"
                      src={category.image}
                      alt={category.name}
                      className="w-full h-24 object-cover rounded-lg mb-2 border-2 border-black"
                    />
                    <p
                      className="text-lg font-bold text-center"
                    >
                      {category.name}
                    </p>
                  </BrutalistCard>
                ))}
              </div>

              {/* CENTER PANEL - Templates */}
              <div className="col-span-8 overflow-y-auto pr-2">
                <h2 className="text-2xl font-bold mb-4">
                  {categories.find((c) => c.id === selectedCategory)?.name}{" "}
                  {t("templateSelection.templates")}
                </h2>
                {loadingTemplates ? (
                  <div className="flex items-center justify-center h-[400px]">
                    <p className="text-2xl font-bold text-gray-400">Loading templates...</p>
                  </div>
                ) : isComingSoon ? (
                  <div data-kiosk-ui="surface" className="flex items-center justify-center h-[400px] w-full border-4 border-dashed border-black rounded-2xl">
                    <div className="text-center">
                      <p className="text-3xl font-bold mb-2">
                        🚧 {t("templateSelection.comingSoon")}
                      </p>
                      <p className="text-gray-600">
                        {t("templateSelection.comingSoonDesc")}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-6">
                    {templates[selectedCategory as keyof typeof templates]?.map(
                      (template) => {
                        const isSelected = Object.values(userTemplates).some(
                          (t) => t?.id === template.id,
                        );

                        return (
                          <BrutalistCard data-kiosk-ui="surface"
                            key={template.id}
                            interactive
                            selected={isSelected}
                            onClick={() => handleTemplateSelect(template)}
                            className={`p-6 cursor-pointer relative ${
                              isSelected ? "scale-95" : "hover:scale-105"
                            } transition-none! hover:!translate-x-0 hover:!translate-y-0 active:!translate-x-0 active:!translate-y-0 hover:!scale-100`}
                          >
                            {isSelected && (
                              <div data-kiosk-ui="icon" style={illustrated ? { backgroundColor: "var(--kiosk-primary)", color: "var(--kiosk-primary-text)", boxShadow: "none" } : undefined} className="absolute top-3 right-3 w-8 h-8 bg-yellow-300 text-black border-2 border-black rounded-full flex items-center justify-center font-black text-sm shadow-[2px_2px_0px_0px_#000] z-10">
                                ✓
                              </div>
                            )}
                            <div data-kiosk-ui="surface" className="aspect-4/6 bg-gray-200 rounded-lg mb-4 border-4 border-black flex items-center justify-center">
                              <ImageWithFallback
                                src={template.previewTemplate}
                                alt={template.name}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <p
                              className="text-xl font-bold text-center"
                            >
                              {template.name}
                            </p>
                          </BrutalistCard>
                        );
                      },
                    )}
                  </div>
                )}
              </div>

              {/* RIGHT PANEL - Selected Templates */}
              {/* RIGHT PANEL - Selected Templates */}
              <div className="col-span-3 overflow-y-auto scrollbar-thin pr-2">
                <h2 className="text-2xl font-bold mb-4">
                  {coupleMode
                    ? t("templateSelection.rightPanel.allTemplate")
                    : t("templateSelection.rightPanel.yourSelections")}
                </h2>

                {/* Your Selections */}
                <div className="space-y-4">
                  {Array.from(
                    { length: coupleMode ? 1 : peopleCount },
                    (_, i) => i + 1,
                  ).map((userNum) => (
                    <BrutalistCard data-kiosk-ui="surface"
                      key={userNum}
                      className={`p-4 ${userNum === currentUser ? "border-8" : ""}`}
                      data-kiosk-selected={illustrated && userNum === currentUser}
                    >
                      {illustrated ? (
                        <IllustratedChoiceRow
                          badge={userNum}
                          template={userTemplates[userNum]}
                          detail={`Template #${userTemplates[userNum]?.id}`}
                          emptyText={t("templateSelection.rightPanel.notSelected")}
                          onRemove={() => handleRemoveTemplate(userNum)}
                        />
                      ) : (
                        <div className="flex items-center gap-4">
                          <div data-kiosk-ui="icon" className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center text-xl font-bold flex-shrink-0">
                            {userNum}
                          </div>
                          <div className="flex-1">
                            {userTemplates[userNum] ? (
                              <div className="flex items-center gap-3 relative">
                                <button data-kiosk-ui="control" data-kiosk-tone="danger"
                                  onClick={() => handleRemoveTemplate(userNum)}
                                  className="absolute -top-2 -right-2 w-8 h-8 bg-red-500 text-white font-bold rounded-full border-2 border-black hover:scale-110"
                                >
                                  ✕
                                </button>
                                <div data-kiosk-ui="surface" className="w-16 h-16 border-4 border-black rounded-lg overflow-hidden">
                                  <ImageWithFallback
                                    src={userTemplates[userNum].previewTemplate}
                                    alt={userTemplates[userNum].name}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div>
                                  <p className="font-bold text-lg">
                                    {userTemplates[userNum].name}
                                  </p>
                                  <p className="text-sm text-gray-600">
                                    Template #{userTemplates[userNum].id}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <p className="text-gray-400 font-bold">
                                {t("templateSelection.rightPanel.notSelected")}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </BrutalistCard>
                  ))}
                </div>

                {/* Your Bonus */}
                {joinedBonus && (
                  <div className="my-4">
                    <h2 className="text-2xl font-bold">
                      {t("templateSelection.bonus.title")}
                    </h2>
                    <p>Bonus ini akan dicetak sebanyak {peopleCount} print!</p>
                  </div>
                )}
                <div className="space-y-4">
                  {joinedBonus &&
                    Array.from(
                      {
                        length:
                          totalSelections - (coupleMode ? 1 : peopleCount),
                      },
                      (_, i) => (coupleMode ? 1 : peopleCount) + i + 1,
                    ).map((slotNum) => (
                      <BrutalistCard data-kiosk-ui="surface"
                        key={slotNum}
                        className={`p-4 ${slotNum === currentUser ? "border-8" : ""}`}
                        data-kiosk-selected={illustrated && slotNum === currentUser}
                      >
                        {illustrated ? (
                            <IllustratedChoiceRow
                              badge="🎁"
                              template={userTemplates[slotNum]}
                              detail={t("templateSelection.bonus.bonusTemplate", { id: userTemplates[slotNum]?.id })}
                              emptyText={t("templateSelection.bonus.notSelected")}
                              onRemove={() => handleRemoveTemplate(slotNum)}
                            />
                          ) : (
                            <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-pink-500 text-white rounded-full flex items-center justify-center text-xl font-bold">
                              🎁
                            </div>
                            <div className="flex-1">
                              {userTemplates[slotNum] ? (
                                <div className="flex items-center gap-3 relative">
                                  <button data-kiosk-ui="control" data-kiosk-tone="danger"
                                    onClick={() => handleRemoveTemplate(slotNum)}
                                    className="absolute -top-2 -right-2 w-8 h-8 bg-red-500 text-white font-bold rounded-full border-2 border-black hover:scale-110"
                                  >
                                    ✕
                                  </button>
                                  <div data-kiosk-ui="surface" className="w-16 h-16 border-4 border-black rounded-lg overflow-hidden">
                                    <ImageWithFallback
                                      src={userTemplates[slotNum].previewTemplate}
                                      alt={userTemplates[slotNum].name}
                                      className="w-full h-full object-cover"
                                    />
                                  </div>
                                  <div>
                                    <p className="font-bold text-lg">
                                      {userTemplates[slotNum].name}
                                    </p>
                                    <p className="text-sm text-gray-600">
                                      {t(
                                        "templateSelection.bonus.bonusTemplate",
                                        {
                                          id: userTemplates[slotNum].id,
                                        },
                                      )}
                                    </p>
                                  </div>
                                </div>
                              ) : (
                                <p className="text-gray-400 font-bold">
                                  {t("templateSelection.bonus.notSelected")}
                                </p>
                              )}
                            </div>
                          </div>
                          )}
                      </BrutalistCard>
                    ))}
                </div>

                <div className="mt-8">
                  <BrutalistButton
                    onClick={handleContinue}
                    disabled={!canContinue}
                    className="w-full"
                    size="md"
                  >
                    {t("templateSelection.continue")}
                  </BrutalistButton>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
