import { describe, expect, it } from "vitest";
import {
  draftFrom,
  duplicateDraft,
} from "@/lib/superadmin/announcement-draft";
import type { Announcement } from "@/lib/superadmin/types";

/**
 * Client request (2026-08-14): duplicate an announcement to reuse it easily.
 *
 * A duplicate is a create that starts pre-filled, which is why it needs no
 * server action of its own. What it must NOT do is copy an announcement
 * verbatim:
 *
 *   · copying `published` would put a second banner on every customer's
 *     dashboard the moment Save is pressed, before the message was changed;
 *   · copying a finished schedule would produce a banner that publishes to
 *     nobody, with nothing on screen explaining why.
 *
 * Everything the admin wanted to reuse must survive, or the feature is
 * pointless.
 */

const SOURCE: Announcement = {
  id: "a-1",
  internalName: "מבצע קיץ",
  message: "20% הנחה עד סוף החודש",
  ctaText: "לפרטים",
  ctaUrl: "https://evolize.io/summer",
  startsAt: "2026-07-01T09:00:00.000Z",
  endsAt: "2026-07-31T21:00:00.000Z",
  allowDismiss: false,
  audience: "by_plan",
  audiencePlans: ["pro"],
  audienceTeamIds: [],
  status: "published",
  viewCount: 412,
  dismissCount: 37,
  createdAt: "2026-06-28T12:00:00.000Z",
};

describe("duplicateDraft — what must carry over", () => {
  it("keeps the content the admin wanted to reuse", () => {
    const d = duplicateDraft(SOURCE);
    expect(d.message).toBe(SOURCE.message);
    expect(d.ctaText).toBe(SOURCE.ctaText);
    expect(d.ctaUrl).toBe(SOURCE.ctaUrl);
  });

  it("keeps the targeting, which is the fiddliest part to re-enter", () => {
    const d = duplicateDraft(SOURCE);
    expect(d.audience).toBe("by_plan");
    expect(d.audiencePlans).toEqual(["pro"]);
    expect(d.audienceTeamIds).toEqual([]);
  });

  it("keeps a non-default dismissibility rather than resetting it", () => {
    // `allowDismiss: false` is a deliberate choice on the original; silently
    // flipping it back to true would make the copy behave differently.
    expect(duplicateDraft(SOURCE).allowDismiss).toBe(false);
  });
});

describe("duplicateDraft — what must NOT carry over", () => {
  it("never inherits published status", () => {
    // The one that would reach customers by accident.
    expect(duplicateDraft(SOURCE).status).toBe("draft");
  });

  it("demotes an archived source to draft too", () => {
    const d = duplicateDraft({ ...SOURCE, status: "archived" });
    expect(d.status).toBe("draft");
  });

  it("clears the schedule so the copy is not born expired", () => {
    const d = duplicateDraft(SOURCE);
    expect(d.startsAt).toBe("");
    expect(d.endsAt).toBe("");
  });

  it("marks the name so two identical rows are distinguishable", () => {
    expect(duplicateDraft(SOURCE).internalName).toBe("מבצע קיץ (עותק)");
  });

  it("does not mutate the announcement it copied", () => {
    const before = JSON.stringify(SOURCE);
    duplicateDraft(SOURCE);
    expect(JSON.stringify(SOURCE)).toBe(before);
  });
});

describe("draftFrom — the edit path is unchanged", () => {
  it("carries status and schedule through for a genuine edit", () => {
    // Editing must NOT apply the duplicate's safety rules, or opening an
    // announcement and saving it would silently unpublish it.
    const d = draftFrom(SOURCE);
    expect(d.status).toBe("published");
    expect(d.internalName).toBe("מבצע קיץ");
    expect(d.startsAt).not.toBe("");
    expect(d.endsAt).not.toBe("");
  });

  it("tolerates an announcement with no schedule", () => {
    const d = draftFrom({ ...SOURCE, startsAt: null, endsAt: null });
    expect(d.startsAt).toBe("");
    expect(d.endsAt).toBe("");
  });
});
