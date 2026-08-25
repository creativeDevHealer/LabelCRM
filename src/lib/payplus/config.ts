/**
 * PayPlus plan + environment resolution.
 *
 * Server-only helpers translating LabelCRM's plan model
 * (growth / advanced × monthly / yearly) into the amounts, product
 * identifiers, and period lengths the PayPlus flow needs. Amounts come from
 * the shared BILLING_PLANS catalogue, with env overrides for testing.
 *
 * Mirrors the shape of the old lib/tranzila/config.ts so the billing layer
 * above it did not have to change.
 */

import { BILLING_PLANS, type BillingPlanId } from "@/lib/db/settings-types";

/** Only paid plans are purchasable. */
// Every tier is paid since Dev Corrections §2.1 retired the ₪0 plan, so
// this is now the whole catalogue rather than a subset of it. Kept as a
// distinct name because "the plans you can check out with" is still a
// different idea from "the plans that exist".
export type PaidPlanId = BillingPlanId;
export type Cadence = "monthly" | "yearly";
// "update_card" captures a fresh card token (amount 0, like trial) but does
// NOT change access/plan — it just replaces the saved payment method.
export type CheckoutMode = "immediate" | "trial" | "update_card";

/** Modes that only capture a card token (no charge today). */
export function isCaptureOnlyMode(mode: CheckoutMode): boolean {
  return mode === "trial" || mode === "update_card";
}

export function isPaidPlan(value: unknown): value is PaidPlanId {
  return value === "basic" || value === "growth" || value === "advanced";
}

export function isCadence(value: unknown): value is Cadence {
  return value === "monthly" || value === "yearly";
}

function envNumber(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

/* -------------------- Credentials -------------------- */

export function resolvePayplusBaseUrl(): string {
  return (
    process.env.PAYPLUS_BASE_URL?.trim().replace(/\/$/, "") ||
    "https://restapi.payplus.co.il/api/v1.0"
  );
}

export function isPayplusConfigured(): boolean {
  return Boolean(
    process.env.PAYPLUS_API_KEY?.trim() &&
      process.env.PAYPLUS_SECRET_KEY?.trim() &&
      process.env.PAYPLUS_PAYMENT_PAGE_UID?.trim(),
  );
}

/* -------------------- Plans + amounts -------------------- */

/** List price for the plan/cadence, from the catalogue (₪, 2 decimals). */
export function resolvePlanAmount(plan: PaidPlanId, cadence: Cadence): number {
  const found = BILLING_PLANS.find((p) => p.id === plan);
  const raw = found
    ? cadence === "monthly"
      ? found.priceMonthly
      : found.priceYearly
    : 0;
  return Math.round(raw * 100) / 100;
}

/**
 * Amount actually charged to the card. Defaults to the list price, but
 * `PAYPLUS_CHARGE_AMOUNT_OVERRIDE` (e.g. `1`) lets you run a real ₪1
 * end-to-end payment test without charging full price.
 */
export function resolveChargeAmount(plan: PaidPlanId, cadence: Cadence): number {
  const override = envNumber("PAYPLUS_CHARGE_AMOUNT_OVERRIDE");
  if (override != null) return override;
  return resolvePlanAmount(plan, cadence);
}

/**
 * Amount the capture-only page authorizes against. PayPlus accepts 0 for a
 * token-only (J2) page — verified live — so a trial page shows ₪0.00 rather
 * than the plan price next to "you will not be charged today".
 */
export function resolveCaptureAuthAmount(): number {
  const configured = envNumber("PAYPLUS_CAPTURE_AUTH_AMOUNT");
  return configured ?? 0;
}

export function resolveProductIdentifier(
  plan: PaidPlanId,
  cadence: Cadence,
): string {
  return `label.${plan}.${cadence}`;
}

export function periodTypeFor(cadence: Cadence): "month" | "year" {
  return cadence === "monthly" ? "month" : "year";
}

export function expiresAtFor(cadence: Cadence): string {
  const now = Date.now();
  const ms =
    cadence === "monthly"
      ? 30 * 24 * 60 * 60 * 1000
      : 365 * 24 * 60 * 60 * 1000;
  return new Date(now + ms).toISOString();
}

/* -------------------- Trial -------------------- */

/** Trial is opt-in via env (marketing "30 days free"). Off by default so a
 *  misconfigured deploy charges immediately rather than giving away access. */
export function isTrialEnabled(): boolean {
  return process.env.PAYPLUS_TRIAL_ENABLED === "true";
}

export function resolveTrialDays(): number {
  const n = envNumber("PAYPLUS_TRIAL_DAYS");
  return n && n > 0 ? Math.floor(n) : 30;
}

export function trialEndsAtFromNow(): string {
  const ms = resolveTrialDays() * 24 * 60 * 60 * 1000;
  return new Date(Date.now() + ms).toISOString();
}

/**
 * Decide the checkout mode. Callers may force a mode (e.g. settings-page
 * upgrades always charge immediately); otherwise it follows the env trial
 * flag. Trial captures the card token (charge_method 5, amount 0) and defers
 * the charge to the renewal cron at trial end.
 */
export function resolveCheckoutMode(force?: CheckoutMode): CheckoutMode {
  if (force) return force;
  return isTrialEnabled() ? "trial" : "immediate";
}

export function resolveSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || process.env.SITE_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return "http://localhost:3000";
}

export function planDisplayName(plan: PaidPlanId): string {
  return BILLING_PLANS.find((p) => p.id === plan)?.name ?? plan;
}
