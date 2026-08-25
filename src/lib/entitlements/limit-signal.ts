/**
 * Turning an entitlement error into the §9 dialog — Dev Corrections §9.
 *
 * Server actions can only return `{ error: string }`, and every view already
 * shows that string in a toast. §9 wants more than a toast: a titled dialog
 * with a "שדרוג מסלול" call to action.
 *
 * Rather than thread a new result shape through every action and every view,
 * this recognises a limit error by its own copy and raises a DOM event. One
 * listener (`UpgradeLimitDialog`, mounted in the dashboard shell) renders the
 * dialog. Call sites gain a single guard:
 *
 *   if (raiseLimitDialog(res.error)) return;
 *   setErrorToast(res.error);
 *
 * so an un-migrated call site degrades to the toast it already showed, which
 * still carries the full §9 wording — a worse presentation, never a missing
 * message.
 *
 * Client-safe.
 */

import {
  LIMIT_DESCRIPTION,
  LIMIT_TITLE,
} from "@/lib/entitlements/messages";

export const LIMIT_EVENT = "label:entitlement-limit";

export type LimitEventDetail = {
  /** The sentence naming the specific limit, e.g. the §9 example line. */
  detail: string;
};

/**
 * Whether a server action's error is an entitlement limit.
 *
 * Matched on the §9 title, which `limitErrorMessage()` always prefixes and
 * nothing else in the app produces. String-matching is unlovely, but the
 * alternative — a discriminated result type on ~40 actions — is a large
 * refactor whose only payoff is this one dialog.
 */
export function isLimitError(message: string | null | undefined): boolean {
  return typeof message === "string" && message.startsWith(LIMIT_TITLE);
}

/** Pull the specific sentence back out of the flattened message. */
export function limitDetailOf(message: string): string {
  const withoutTitle = message.slice(LIMIT_TITLE.length);
  const withoutDescription = withoutTitle.replace(LIMIT_DESCRIPTION, "");
  const trimmed = withoutDescription.trim();
  // If the message was not in the expected shape, showing the whole thing is
  // better than showing nothing.
  return trimmed || message;
}

/**
 * Raise the §9 dialog for a limit error.
 *
 * Returns true when it handled the message, so the caller can skip its toast.
 * Returns false for every other error, which is what keeps this safe to put in
 * front of existing error handling.
 */
export function raiseLimitDialog(message: string | null | undefined): boolean {
  if (typeof window === "undefined") return false;
  if (!isLimitError(message)) return false;
  window.dispatchEvent(
    new CustomEvent<LimitEventDetail>(LIMIT_EVENT, {
      detail: { detail: limitDetailOf(message as string) },
    }),
  );
  return true;
}
