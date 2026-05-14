/**
 * Onboarding draft, stored in localStorage per-user.
 *
 * Keyed by user id so a different account on the same browser starts fresh —
 * we never write to Supabase until the user finishes step 3.
 */

export type OnboardingDraft = {
  fullName?: string;
  company?: string;
  occupation?: string | null;
  occupationOther?: string;
  clientVolume?: string | null;
  mainGoal?: string | null;
  leadSources?: string[];
  leadSourceOther?: string;
};

const STORAGE_PREFIX = "label:onboarding:";

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

export function readOnboardingDraft(userId: string): OnboardingDraft {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return raw ? (JSON.parse(raw) as OnboardingDraft) : {};
  } catch {
    return {};
  }
}

export function writeOnboardingDraft(
  userId: string,
  patch: OnboardingDraft,
): void {
  if (typeof window === "undefined") return;
  try {
    const current = readOnboardingDraft(userId);
    const next = { ...current, ...patch };
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Quota or permission errors — draft is best-effort.
  }
}

export function clearOnboardingDraft(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // ignore
  }
}
