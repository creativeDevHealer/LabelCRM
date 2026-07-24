/**
 * Meta event names + parameter string literals, per the "SDK protocol
 * implementation" brief.
 *
 * NOTE — some strings intentionally preserve the brief's exact spelling
 * (including its typos) because Meta matches these literally and the marketing
 * dashboard/filters are configured against the brief. Change them ONLY in sync
 * with the Meta Events Manager setup. Flagged inline where they look wrong.
 */

export const META_CURRENCY = "ILS" as const;

/** Standard Meta events + the one custom event ("InitialPayment") the brief adds. */
export const MetaEvent = {
  PageView: "PageView",
  ViewContent: "ViewContent",
  CompleteRegistration: "CompleteRegistration",
  InitiateCheckout: "InitiateCheckout",
  Subscribe: "Subscribe",
  /** Custom event (not a Meta standard event) — sent verbatim as the brief names it. */
  InitialPayment: "InitialPayment",
  Purchase: "Purchase",
} as const;
export type MetaEventName = (typeof MetaEvent)[keyof typeof MetaEvent];

export const ContentType = {
  /** Brief spelling — "registartion_paget" (sic). Do not "fix" without updating Meta. */
  registration: "registartion_paget",
  subscription: "subscription",
  product: "product",
  initialPayment: "InitialPayment",
} as const;

/**
 * Brief specifies registration_method "phone_otp". The app actually verifies via
 * EMAIL OTP (see src/app/(auth)/verify/actions.ts) — kept as the brief's literal
 * value so their Meta filter matches; flip to "email_otp" if they'd rather the
 * data reflect reality.
 */
export const REGISTRATION_METHOD = "phone_otp" as const;

export const SUBSCRIPTION_TERM_MONTHLY = "monthly" as const;

/**
 * Deterministic event ids for browser/server deduplication. Meta dedupes on
 * (event_name, event_id); deriving the id from the session/transaction means the
 * SDK event and the CAPI event agree without persisting a shared UUID.
 */
export const eventId = {
  initiateCheckout: (sessionId: string) => `ic_${sessionId}`,
  subscribe: (sessionId: string) => `sub_${sessionId}`,
  initialPayment: (txnId: string) => `ip_${txnId}`,
  purchase: (txnId: string) => `pur_${txnId}`,
  completeRegistration: (userId: string) => `cr_${userId}`,
} as const;
