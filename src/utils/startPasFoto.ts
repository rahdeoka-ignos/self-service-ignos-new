import type { NavigateFunction } from "react-router";
import type { ServicePricing } from "../types/pricing";
import { setSessionService, startSessionCustomer } from "./sessionTracker";

/** Pas Foto has no people count, template or Story step: arrange the photos (/pasfoto, printed when the package has it), then the softcopy. */
export async function startPasFoto(service: ServicePricing, navigate: NavigateFunction) {
  setSessionService(service.id);
  await startSessionCustomer();
  const state = {
    serviceId: service.id, peopleCount: 1, coupleMode: false, joinedBonus: false, makeStory: false, extraCharge: 0,
    templates: [], orders: [], a4Count: 0, miscAddons: [], pasfotoSheets: 0,
  };
  navigate("/pasfoto", { state });
}
