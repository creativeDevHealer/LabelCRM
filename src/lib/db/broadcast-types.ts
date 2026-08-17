/**
 * Client-safe broadcast types and constants (no server imports).
 *
 * Split out for the same reason as `billing-types` / `contact-types`: the DAL
 * next door starts with `@/lib/supabase/server`, which reaches `next/headers`.
 * A Client Component may import a TYPE from there safely — types are erased at
 * compile time — but importing a VALUE pulls that whole chain into the browser
 * bundle and fails the production build with
 * "You're importing a component that needs next/headers".
 *
 * `BROADCAST_TITLE_MAX` is exactly such a value: the composer needs it for
 * `maxLength`, and the DAL needs it to enforce the same bound server-side. It
 * belongs here, where both can reach it.
 */

export type BroadcastChannel = "whatsapp" | "email";
export type BroadcastStatus = "running" | "completed" | "stopped" | "failed";

export type BroadcastRecipient = {
  id: string;
  name: string;
  phone: string;
  email: string;
};

export type Broadcast = {
  id: string;
  channel: BroadcastChannel;
  subject: string;
  message: string;
  isHtml: boolean;
  recipients: BroadcastRecipient[];
  batchSize: number;
  batchDelaySeconds: number;
  status: BroadcastStatus;
  totalCount: number;
  sentCount: number;
  failedCount: number;
  nextBatchAt: string;
  lastError: string | null;
  createdAt: string;
  completedAt: string | null;
};

/**
 * Longest broadcast title we store. Enforced in the UI (`maxLength`) so typing
 * stops at the limit, and again in the DAL, which is the boundary that actually
 * decides — the action is reachable without the form.
 */
export const BROADCAST_TITLE_MAX = 80;
