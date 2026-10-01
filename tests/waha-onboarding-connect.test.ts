import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Client report (2026-09-30) — "WhatsApp connection during onboarding: clicking
 * Connect does not generate the QR code."
 *
 * /onboarding/integrations runs before /onboarding/plan starts the trial, so
 * the user has no subscription there and the billing read gate is closed. The
 * connect action wrote the session row, then read it back through the GATED
 * integrations list, got nothing, and reported "not configured" — no QR.
 *
 * These tests run the real action and DAL against an in-memory
 * `user_integrations` table with the read gate closed.
 */

type Row = {
  integration_id: string;
  state: string;
  config: Record<string, unknown>;
  connected_at: string | null;
};

const USER_ID = "user-1";
let table: Row[] = [];
const readAllowed = vi.fn();
const getSessionStatus = vi.fn();

function fakeSupabase() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: USER_ID } } }),
      getClaims: async () => ({ data: { claims: { sub: USER_ID } } }),
    },
    from: () => ({
      select: async () => ({ data: table.map((r) => ({ ...r })), error: null }),
      upsert: (row: Row & { workspace_user_id: string }) => {
        const rest: Row = {
          integration_id: row.integration_id,
          state: row.state,
          config: row.config,
          connected_at: row.connected_at,
        };
        table = table.filter((r) => r.integration_id !== rest.integration_id);
        table.push(rest);
        return {
          select: () => ({ single: async () => ({ data: rest, error: null }) }),
        };
      },
    }),
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeSupabase() }));
vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: () => readAllowed() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/waha/client", () => ({
  isWahaConfigured: () => true,
  sessionNameFor: (id: string) => `w-${id}`,
  ensureSession: async () => "STARTING",
  getSessionStatus: (s: string) => getSessionStatus(s),
  getQrDataUrl: async () => "data:image/png;base64,QR",
  deleteSession: async () => {},
}));
vi.mock("@/lib/whatsapp/provider", () => ({ WAHA_INTEGRATION_ID: "whatsapp-waha" }));
vi.mock("@/lib/analytics/events", () => ({ trackEvent: async () => {} }));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/waha/history", () => ({ importWhatsAppHistory: async () => ({}) }));

import { connectWahaAction, wahaStatusAction } from "@/app/dashboard/integrations/waha-actions";
import { listUserIntegrations, listOwnIntegrationsForConnect } from "@/lib/db/integrations";

beforeEach(() => {
  table = [];
  // Onboarding: no subscription yet, so the CRM read gate is closed.
  readAllowed.mockResolvedValue(false);
  getSessionStatus.mockResolvedValue({ status: "SCAN_QR_CODE" });
});

describe("WhatsApp connect before the user has a subscription", () => {
  it("Connect returns the QR, not 'not configured'", async () => {
    const res = await connectWahaAction();
    expect(res.error).toBeUndefined();
    expect(res.status?.configured).toBe(true);
    expect(res.status?.status).toBe("SCAN_QR_CODE");
    expect(res.status?.qr).toBe("data:image/png;base64,QR");
  });

  it("the panel's poll keeps seeing the session it just created", async () => {
    await connectWahaAction();
    const status = await wahaStatusAction();
    expect(status.configured).toBe(true);
    expect(status.qr).not.toBeNull();
  });

  it("the scan completing flips the row to connected", async () => {
    await connectWahaAction();
    getSessionStatus.mockResolvedValue({
      status: "WORKING",
      me: { id: "972501234567@c.us" },
    });
    const status = await wahaStatusAction();
    expect(status.status).toBe("WORKING");
    expect(status.phone).toBe("972501234567");
    const row = table.find((r) => r.integration_id === "whatsapp-waha");
    expect(row?.state).toBe("connected");
  });
});

describe("integrations reads", () => {
  it("the CRM list stays gated; the connect-flow read does not", async () => {
    table = [
      { integration_id: "google-calendar", state: "connected", config: {}, connected_at: null },
    ];
    expect(await listUserIntegrations()).toEqual([]);
    expect(await listOwnIntegrationsForConnect()).toHaveLength(1);
  });
});
