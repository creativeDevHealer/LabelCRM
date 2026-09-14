import { describe, it, expect } from "vitest";
import {
  leadWebhooksState,
  mergeCatalogWithState,
} from "@/lib/db/integrations-catalog";

// Corrections doc item 1 — the landing-page webhooks card always read
// "not connected", because its state was looked up in user_integrations,
// which no webhook code writes. It's derived from the webhooks now.
describe("leadWebhooksState", () => {
  it("is disconnected with no webhooks", () => {
    expect(leadWebhooksState([])).toBe("disconnected");
  });

  it("is connected as soon as one webhook is live", () => {
    expect(leadWebhooksState(["awaiting_sample", "active"])).toBe("connected");
    expect(leadWebhooksState(["paused", "active"])).toBe("connected");
  });

  it("is waiting while a webhook still needs its test lead or approval", () => {
    expect(leadWebhooksState(["awaiting_sample"])).toBe("waiting");
    expect(leadWebhooksState(["awaiting_mapping", "paused"])).toBe("waiting");
  });

  it("is disconnected when every webhook is paused", () => {
    expect(leadWebhooksState(["paused", "paused"])).toBe("disconnected");
  });
});

describe("mergeCatalogWithState — lead-webhooks override", () => {
  it("lets the derived entry win over a stale user_integrations row", () => {
    const merged = mergeCatalogWithState([
      { integrationId: "lead-webhooks", state: "disconnected", config: {}, connectedAt: null },
      { integrationId: "lead-webhooks", state: "connected", config: {}, connectedAt: null },
    ]);
    expect(merged.find((i) => i.id === "lead-webhooks")?.state).toBe("connected");
  });
});
