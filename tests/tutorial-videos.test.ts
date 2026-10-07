import { describe, expect, it } from "vitest";
import {
  TUTORIAL_TOPICS,
  TUTORIAL_VIDEOS,
  tutorialEmbedUrl,
  tutorialForIntegration,
} from "@/lib/help/tutorial-videos";
import { INTEGRATIONS_CATALOG } from "@/lib/db/integrations-catalog";

describe("tutorial videos", () => {
  it("maps each video to real integrations and a known topic", () => {
    const ids = new Set(INTEGRATIONS_CATALOG.map((i) => i.id));
    const topics = new Set(TUTORIAL_TOPICS.map((t) => t.id));
    for (const v of TUTORIAL_VIDEOS) {
      expect(v.youtubeId).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(topics.has(v.topic)).toBe(true);
      for (const id of v.integrationIds) expect(ids.has(id)).toBe(true);
    }
  });

  it("covers the four integrations in the client brief", () => {
    for (const id of ["lead-webhooks", "facebook-lead-forms", "whatsapp-waha", "google-calendar"]) {
      expect(tutorialForIntegration(id)).toBeDefined();
    }
    expect(tutorialForIntegration("zapier")).toBeUndefined();
  });

  it("embeds without the share-tracking parameter", () => {
    const url = tutorialEmbedUrl(TUTORIAL_VIDEOS[0]);
    expect(url).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}\?rel=0$/);
  });
});
