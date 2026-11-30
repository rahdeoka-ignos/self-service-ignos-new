import { apiFetch } from "../../../utils/api";

export type OnboardingStep = {
  id: string;
  label: string;
  hint: string;
  path?: string;
  action?: "change-pin";
  done: boolean;
};

export type OnboardingStatus = {
  tourDone: boolean;
  checklistDismissed: boolean;
  steps: OnboardingStep[];
  doneCount: number;
  total: number;
  allDone: boolean;
};

const URL = "http://localhost:5000/api/onboarding";

export async function fetchOnboarding(): Promise<OnboardingStatus | null> {
  try {
    const res = await apiFetch(URL);
    if (!res.ok) return null;
    const data = await res.json();
    return data.success ? data : null;
  } catch {
    return null;
  }
}

export async function saveOnboarding(patch: { tourDone?: boolean; checklistDismissed?: boolean }): Promise<OnboardingStatus | null> {
  try {
    const res = await apiFetch(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (!res.ok) return null;
    const data = await res.json();
    return data.success ? data : null;
  } catch {
    return null;
  }
}
