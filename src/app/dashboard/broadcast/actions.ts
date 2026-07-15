"use server";

/**
 * Dev Corrections §8/§9 — broadcast server actions: WhatsApp (Green API)
 * connection management, broadcast lifecycle (create / poll / stop), and
 * the recipient source (team contacts).
 */

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { listContacts } from "@/lib/db/contacts";
import {
  createBroadcast,
  getBroadcast,
  getRunningBroadcast,
  listBroadcasts,
  stopBroadcast,
  type Broadcast,
  type BroadcastChannel,
  type BroadcastRecipient,
} from "@/lib/db/broadcasts";
import {
  listUserIntegrations,
  upsertUserIntegration,
  disconnectUserIntegration,
} from "@/lib/db/integrations";
import {
  createPartnerInstance,
  deletePartnerInstance,
  getInstanceState,
  getQrCode,
  isGreenApiPartnerConfigured,
  type GreenApiConfig,
  type GreenApiState,
} from "@/lib/greenapi/client";

/* ---------------------------------------------------------------------------
 * WhatsApp (Green API) connection
 * ------------------------------------------------------------------------- */

export type WhatsAppStatus = {
  configured: boolean;
  state: GreenApiState | "disconnected";
  /** Base64 PNG while a QR scan is pending. */
  qr: string | null;
  /** True when the one-click QR flow is available (partner token set) —
   *  the UI then hides the manual credentials form entirely. */
  partnerMode: boolean;
};

async function loadGreenApiConfig(): Promise<GreenApiConfig | null> {
  const integrations = await listUserIntegrations();
  const row = integrations.find((i) => i.integrationId === "whatsapp-green");
  const cfg = row?.config as Partial<GreenApiConfig> | undefined;
  if (!cfg?.instance_id || !cfg?.api_token) return null;
  return { instance_id: cfg.instance_id, api_token: cfg.api_token };
}

/** Save Green API credentials and report the resulting instance state. */
export async function saveWhatsAppCredentialsAction(input: {
  instanceId: string;
  apiToken: string;
}): Promise<{ status?: WhatsAppStatus; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const instance_id = input.instanceId.trim();
  const api_token = input.apiToken.trim();
  if (!instance_id || !api_token) {
    return { error: "יש להזין Instance ID ו-API Token מחשבון Green API" };
  }
  const cfg: GreenApiConfig = { instance_id, api_token };
  const state = await getInstanceState(cfg);
  if (state === "unknown") {
    return { error: "לא ניתן להתחבר ל-Green API — בדוק את הפרטים" };
  }
  const res = await upsertUserIntegration({
    integrationId: "whatsapp-green",
    state: state === "authorized" ? "connected" : "waiting",
    config: cfg,
  });
  if (res.error) return { error: res.error };
  revalidatePath("/dashboard/integrations");
  return { status: await whatsAppStatusAction() };
}

/** Lee brief §1 — one-click connect: with a partner token configured we
 *  mint the Green API instance server-side, so the user's whole flow is
 *  Connect → scan QR. Reuses an existing instance if one is saved. */
export async function connectWhatsAppAction(): Promise<{
  status?: WhatsAppStatus;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  if (!isGreenApiPartnerConfigured()) {
    return { error: "חיבור בלחיצה אינו מוגדר בשרת (חסר GREEN_API_PARTNER_TOKEN)" };
  }
  const existing = await loadGreenApiConfig();
  if (!existing) {
    const created = await createPartnerInstance(`labelcrm-${Date.now()}`);
    if (created.error || !created.cfg) {
      return { error: `יצירת חיבור נכשלה: ${created.error}` };
    }
    const res = await upsertUserIntegration({
      integrationId: "whatsapp-green",
      state: "waiting",
      config: { ...created.cfg, partner_created: true },
    });
    if (res.error) return { error: res.error };
    // Fresh instances take a moment to boot before the QR is available.
  }
  return { status: await whatsAppStatusAction() };
}

/** Poll connection state; returns the QR while a scan is pending. */
export async function whatsAppStatusAction(): Promise<WhatsAppStatus> {
  const partnerMode = isGreenApiPartnerConfigured();
  const cfg = await loadGreenApiConfig();
  if (!cfg)
    return { configured: false, state: "disconnected", qr: null, partnerMode };
  const state = await getInstanceState(cfg);
  let qr: string | null = null;
  if (state === "notAuthorized") qr = await getQrCode(cfg);
  if (state === "authorized") {
    // Flip the integration to connected once the scan completes so the
    // integrations page reflects reality without a manual refresh.
    await upsertUserIntegration({
      integrationId: "whatsapp-green",
      state: "connected",
      config: cfg,
    });
  }
  return { configured: true, state, qr, partnerMode };
}

export async function disconnectWhatsAppAction(): Promise<{ error?: string }> {
  // Partner-created instances are deleted at Green API too so they don't
  // accumulate billing under the partner account.
  const integrations = await listUserIntegrations();
  const row = integrations.find((i) => i.integrationId === "whatsapp-green");
  const cfg = row?.config as
    | (Partial<GreenApiConfig> & { partner_created?: boolean })
    | undefined;
  if (cfg?.partner_created && cfg.instance_id) {
    await deletePartnerInstance(cfg.instance_id);
  }
  const res = await disconnectUserIntegration("whatsapp-green");
  revalidatePath("/dashboard/integrations");
  return res;
}

/* ---------------------------------------------------------------------------
 * Recipients — team contacts with the relevant handle per channel.
 * ------------------------------------------------------------------------- */

export type BroadcastContact = {
  id: string;
  name: string;
  phone: string;
  email: string;
  type: string;
  status: string;
};

export async function listBroadcastContactsAction(): Promise<BroadcastContact[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  const contacts = await listContacts();
  return contacts.map((c) => ({
    id: c.id,
    name: c.fullName,
    phone: c.phone ?? "",
    email: c.email ?? "",
    type: c.type,
    status: c.status,
  }));
}

/* ---------------------------------------------------------------------------
 * Broadcast lifecycle
 * ------------------------------------------------------------------------- */

export async function createBroadcastAction(input: {
  channel: BroadcastChannel;
  subject?: string;
  message: string;
  isHtml?: boolean;
  recipients: BroadcastRecipient[];
  batchSize: number;
  batchDelaySeconds: number;
}): Promise<{ data?: Broadcast; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  // §8.1 / §9.1 — refuse to start without a working channel connection so
  // the failure happens at click time, not silently inside the worker.
  if (input.channel === "whatsapp") {
    const cfg = await loadGreenApiConfig();
    if (!cfg) return { error: "יש לחבר WhatsApp לפני שליחת תפוצה" };
    const state = await getInstanceState(cfg);
    if (state !== "authorized") {
      return { error: "חיבור ה-WhatsApp אינו פעיל — סרוק את קוד ה-QR" };
    }
  } else {
    const integrations = await listUserIntegrations();
    const gmail = integrations.find((i) => i.integrationId === "gmail");
    if (!gmail || gmail.state !== "connected") {
      return { error: "יש לחבר חשבון Gmail לפני שליחת תפוצת מייל" };
    }
  }

  const res = await createBroadcast(input);
  if (!res.error) revalidatePath("/dashboard/broadcast");
  return res;
}

export async function getBroadcastStatusAction(
  id: string,
): Promise<Broadcast | null> {
  return getBroadcast(id);
}

export async function getRunningBroadcastAction(
  channel: BroadcastChannel,
): Promise<Broadcast | null> {
  return getRunningBroadcast(channel);
}

export async function listBroadcastsAction(): Promise<Broadcast[]> {
  return listBroadcasts();
}

export async function stopBroadcastAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await stopBroadcast(id);
  if (!res.error) revalidatePath("/dashboard/broadcast");
  return res;
}
