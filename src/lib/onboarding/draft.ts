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

/** The draft key before an account exists (Dev Corrections 13: the
 *  questionnaire runs signed-out). */
export const ANONYMOUS_DRAFT_ID = "anon";

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

function readRaw(id: string): OnboardingDraft {
  const raw = window.localStorage.getItem(storageKey(id));
  return raw ? (JSON.parse(raw) as OnboardingDraft) : {};
}

/**
 * Read the draft. For a signed-in user, answers given while signed out are
 * adopted on first read: merged over anything the account already had (the
 * anonymous answers are the newer ones) and the anonymous copy removed, so
 * they cannot leak into a different account later on this browser.
 */
export function readOnboardingDraft(userId: string): OnboardingDraft {
  if (typeof window === "undefined") return {};
  try {
    if (userId === ANONYMOUS_DRAFT_ID) return readRaw(userId);
    const anon = readRaw(ANONYMOUS_DRAFT_ID);
    if (Object.keys(anon).length === 0) return readRaw(userId);
    const merged = { ...readRaw(userId), ...anon };
    window.localStorage.setItem(storageKey(userId), JSON.stringify(merged));
    window.localStorage.removeItem(storageKey(ANONYMOUS_DRAFT_ID));
    return merged;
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

/* -------------------------------------------------------------------------
 * Migration → processing handoff.
 *
 * The final onboarding step hands the resolved payload to the /processing
 * screen, which runs the actual import work and shows the spinner while it
 * genuinely runs (instead of a fixed fake delay). We use sessionStorage —
 * it survives the client-side navigation but is scoped to the tab and
 * cleared on close, and it comfortably holds the parsed-contacts array.
 * ---------------------------------------------------------------------- */

const PENDING_KEY = "label:onboarding:pending";
const ERROR_KEY = "label:onboarding:error";

/** Serializable handoff — `payload` is the OnboardingPayload for the
 *  server action; `userId` lets the processing screen clear the draft on
 *  success. Typed loosely so this module stays free of server imports. */
export type PendingOnboarding<TPayload = unknown> = {
  payload: TPayload;
  userId: string;
};

export function writePendingOnboarding(data: PendingOnboarding): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(data));
  } catch {
    // Quota / permission — the processing screen falls back to skipping.
  }
}

/** Read the pending handoff AND remove it in one shot, so a duplicate
 *  effect run (e.g. React StrictMode's double-mount in dev) can't kick
 *  off the import a second time. */
export function takePendingOnboarding<
  TPayload = unknown,
>(): PendingOnboarding<TPayload> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_KEY);
    return JSON.parse(raw) as PendingOnboarding<TPayload>;
  } catch {
    return null;
  }
}

export function setOnboardingError(message: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(ERROR_KEY, message);
  } catch {
    // ignore
  }
}

export function takeOnboardingError(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const msg = window.sessionStorage.getItem(ERROR_KEY);
    if (msg) window.sessionStorage.removeItem(ERROR_KEY);
    return msg;
  } catch {
    return null;
  }
}
