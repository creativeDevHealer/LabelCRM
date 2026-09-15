"use server";

/**
 * Dev Corrections §8/§9 — broadcast server actions: WhatsApp connection
 * status, broadcast lifecycle (create / poll / stop), and the recipient
 * source (team contacts).
 */

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { listPickerContacts } from "@/lib/db/contact-groups";
import {
  createBroadcast,
  getBroadcast,
  getRunningBroadcast,
  listBroadcasts,
  renameBroadcast,
  stopBroadcast,
  type Broadcast,
  type BroadcastChannel,
  type BroadcastRecipient,
} from "@/lib/db/broadcasts";
import { listUserIntegrations } from "@/lib/db/integrations";
import { wahaStatusAction } from "@/app/dashboard/integrations/waha-actions";

/* ---------------------------------------------------------------------------
 * WhatsApp connection status
 *
 * The connect flow itself (QR scan) lives in WahaConnectPanel, shared with the
 * integrations screen. This action only answers "can this workspace send?" so
 * the channel picker can show a connected badge and block sending otherwise.
 * ------------------------------------------------------------------------- */

export type WhatsAppStatus = {
  connected: boolean;
  phone: string | null;
};

export async function whatsAppStatusAction(): Promise<WhatsAppStatus> {
  const status = await wahaStatusAction();
  return {
    connected: status.status === "WORKING",
    phone: status.phone,
  };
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
  // Spec 8 §18 — the light, range-paged list: the full `listContacts()` row
  // (custom fields, UTM, extended info) was shipped only to be thrown away,
  // and a single unpaged select is capped by PostgREST's max_rows.
  return listPickerContacts();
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
    const wa = await wahaStatusAction();
    if (!wa.configured) return { error: "יש לחבר וואטסאפ לפני שליחת תפוצה" };
    if (wa.status !== "WORKING") {
      return { error: "חיבור הוואטסאפ אינו פעיל — סרוק את קוד ה-QR" };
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

/**
 * Client request — rename a past broadcast so the history is readable.
 *
 * Gated on the WRITE billing check rather than the read one: it modifies the
 * workspace's data, even though it sends nothing. `meter: false` because
 * renaming a row is not a billable send.
 */
export async function renameBroadcastAction(
  id: string,
  title: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError({ meter: false });
  if (gate) return { error: gate };

  const res = await renameBroadcast(id, title);
  if (!res.error) revalidatePath("/dashboard/broadcast");
  return res;
}

export async function stopBroadcastAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await stopBroadcast(id);
  if (!res.error) revalidatePath("/dashboard/broadcast");
  return res;
}
