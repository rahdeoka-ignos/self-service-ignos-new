import { KioskQuantityControl } from "../../components/KioskQuantityControl";
import { useState } from "react";
import { useNavigate } from "react-router";
import { BrutalistCard } from "../../components/BrutalistCard";
import { BrutalistButton } from "../../components/BrutalistButton";
import { useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { usePricing } from "../../../context/PricingContext";
import { DEFAULT_PRICING } from "../../../types/pricing";

const EMOJI: Record<string, string> = {
  "flower-hotwheels": "🌸",
  "cetak-bingkai3d-10r": "🖼️",
  "cermin-foto-3d": "🪞",
  "boneka-tabung": "🧸",
  "puzzle-foto": "🧩",
  "photo-calender": "📅",
};

/** Add-ons that only need an amount; the route is the add-on's id. */
export function FlowerHotwheelsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [quantity, setQuantity] = useState(0);
  const [step, setStep] = useState<"input" | "result">("input");
  const { t } = useTranslation();
  const { pricing, formatPrice } = usePricing();
  const routeId = location.pathname.slice(1);
  const id = EMOJI[routeId] ? routeId : "flower-hotwheels";
  const addon = pricing?.addons?.find((a) => a.id === id);
  // The receipt and the cashier keep the product's fixed name; only the screen follows the language.
  const productName = DEFAULT_PRICING.addons.find((a) => a.id === id)!.title;
  const title = t(`addons.items.${id}.title`);
  const priceLine = [
    addon && addon.price > 0 ? t("addons.order.each", { price: formatPrice(addon.price) }) : "",
    addon?.isPreorder ? t("addons.order.preorder") : "",
  ].filter(Boolean).join(" · ");

  const handleNext = () => {
    if (quantity <= 0) return;
    setStep("result");
  };

  return (
    <div className="kiosk-screen min-h-screen bg-gray-100 flex items-center justify-center p-8">
      <div className="max-w-3xl w-full">
        {step === "input" ? (
          <>
            {/* Title */}
            <div className="text-center mb-12">
              <h1 className="text-5xl font-bold mb-4">
                {title}
              </h1>
              <p className="text-xl text-gray-700">{t(`addons.items.${id}.description`)}</p>
              {priceLine && <p className="mt-3 text-2xl font-bold">{priceLine}</p>}
            </div>

            <BrutalistCard data-kiosk-ui="surface" className="p-10 text-center">
              <div className="mx-auto mb-10 max-w-[280px]">
                <KioskQuantityControl value={quantity} label={title} onChange={setQuantity} />
              </div>

              {/* Actions */}
              <div className="flex gap-4">
                <BrutalistButton
                  variant="outline"
                  className="w-full"
                  onClick={() => navigate(-1)}
                >
                  {t("navigation.back")}
                </BrutalistButton>

                <BrutalistButton
                  className="w-full"
                  onClick={handleNext}
                  disabled={quantity === 0}
                >
                  {t("peopleCount.continue")}
                </BrutalistButton>
              </div>
            </BrutalistCard>
          </>
        ) : (
          <>
            {/* Result */}
            <div className="text-center mb-12">
              <h1 className="text-5xl font-bold mb-4">
                {title}
              </h1>
            </div>

            <BrutalistCard data-kiosk-ui="surface" className="p-10 text-center">
              <div className="text-6xl mb-4">{EMOJI[id]}</div>

              <h2 className="text-3xl font-bold mb-6">{t("addons.order.total")}</h2>

              <div className="text-6xl font-bold mb-6">{quantity}</div>

              <p className="text-2xl text-gray-700 mb-8">
                {t("addons.order.callStaff")}
              </p>

              <BrutalistButton
                className="w-full"
                onClick={() =>
                  navigate("/add-ons", {
                    state: {
                      ...location.state,
                      miscAddons: [
                        ...(location.state?.miscAddons ?? []),
                        { name: productName, qty: quantity, productId: id, kind: "addon" },
                      ],
                    },
                  })
                }
              >
                {t("addons.order.back")}
              </BrutalistButton>
            </BrutalistCard>
          </>
        )}
      </div>
    </div>
  );
}
