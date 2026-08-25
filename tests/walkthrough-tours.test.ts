import { describe, it, expect } from "vitest";
import {
  CONTEXTUAL_TOURS,
  DISABLE_CONFIRM,
  INITIAL_TOUR,
  TOUR_BUTTONS,
  contextualTourFor,
  progressLabel,
} from "@/lib/walkthrough/tours";

/**
 * Dev Corrections §17–§31 — the walkthrough content and its routing.
 *
 * The routing test matters most: contextual tours are matched by path prefix,
 * and a naive first-match would show the contacts tour on the groups screen —
 * `/dashboard/contacts/groups` starts with `/dashboard/contacts`.
 */

describe("initial walkthrough (§17 layer 1)", () => {
  it("covers 4–5 features plus the completion card", () => {
    // §17: "Show approximately 4–5 important features during the user's first
    // entry." §31 adds the closing card on top of those.
    const anchored = INITIAL_TOUR.steps.filter((s) => s.target);
    expect(anchored.length).toBeGreaterThanOrEqual(4);
    expect(anchored.length).toBeLessThanOrEqual(5);
    expect(INITIAL_TOUR.steps.length).toBe(anchored.length + 1);
  });

  it("visits the §20–§24 features in order", () => {
    expect(INITIAL_TOUR.steps.map((s) => s.target)).toEqual([
      "nav-assistant", // §20
      "nav-dashboard", // §21
      "nav-contacts", // §22
      "nav-tasks", // §23
      "nav-integrations", // §24
      undefined, // §31 completion — no anchor
    ]);
  });

  it("ends on the §31 completion card with its own CTA", () => {
    const last = INITIAL_TOUR.steps.at(-1)!;
    expect(last.title).toContain("זהו, אתם מוכנים להתחיל");
    expect(last.cta).toBe("מתחילים לעבוד");
    expect(last.placement).toBe("center");
  });

  it("opens with the §20 assistant pitch", () => {
    const first = INITIAL_TOUR.steps[0];
    expect(first.title).toContain("העוזר האישי של Label");
    // §20's worked example has to survive; it is the line that makes the
    // feature legible.
    expect(first.body.join(" ")).toContain("סיימתי פגישה עם דני");
  });

  it("gives every step something to say", () => {
    for (const step of INITIAL_TOUR.steps) {
      expect(step.body.length).toBeGreaterThan(0);
      for (const p of step.body) expect(p.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("contextual walkthroughs (§17 layer 2, §25–§30)", () => {
  it("has one short step each", () => {
    // §17: "show a small explanation relevant to that screen" — an
    // explanation, not a second tour.
    for (const entry of CONTEXTUAL_TOURS) {
      expect(entry.tour.steps.length, entry.path).toBe(1);
    }
  });

  it("covers every screen the spec names", () => {
    const ids = CONTEXTUAL_TOURS.map((e) => e.tour.id).sort();
    expect(ids).toEqual(
      [
        "broadcasts", // §29
        "calendar", // §28
        "contacts", // §22
        "documents", // §27
        "groups", // §26
        "lead-sources", // §25
        "whatsapp", // §30
      ].sort(),
    );
  });

  it("prefers the most specific route", () => {
    // The bug this guards: /dashboard/contacts/groups also starts with
    // /dashboard/contacts, so a first-match lookup shows the wrong tour.
    expect(contextualTourFor("/dashboard/contacts")?.id).toBe("contacts");
    expect(contextualTourFor("/dashboard/contacts/groups")?.id).toBe("groups");
    expect(contextualTourFor("/dashboard/integrations/lead-sources")?.id).toBe(
      "lead-sources",
    );
  });

  it("matches nested routes under a screen", () => {
    expect(contextualTourFor("/dashboard/documents/abc-123")?.id).toBe(
      "documents",
    );
  });

  it("returns nothing for screens with no tour", () => {
    expect(contextualTourFor("/dashboard")).toBeNull();
    expect(contextualTourFor("/dashboard/settings")).toBeNull();
    expect(contextualTourFor("/dashboard/users")).toBeNull();
  });

  it("does not match a route that merely shares a prefix segment", () => {
    // /dashboard/contacts-export must not resolve to the contacts tour.
    expect(contextualTourFor("/dashboard/contacts-export")).toBeNull();
  });
});

describe("terminology", () => {
  it("says קנבן, never Kanban (§22)", () => {
    const allCopy = [
      ...INITIAL_TOUR.steps,
      ...CONTEXTUAL_TOURS.flatMap((e) => e.tour.steps),
    ]
      .flatMap((s) => [s.title ?? "", ...s.body])
      .join(" ");
    expect(allCopy).not.toMatch(/kanban/i);
    expect(allCopy).toContain("קנבן");
  });

  it("spells WhatsApp as וואטסאפ throughout (§38)", () => {
    const allCopy = [
      ...INITIAL_TOUR.steps,
      ...CONTEXTUAL_TOURS.flatMap((e) => e.tour.steps),
    ]
      .flatMap((s) => [s.title ?? "", ...s.body])
      .join(" ");
    expect(allCopy).toContain("וואטסאפ");
    // The wrong spelling is the correct one minus its alef.
    expect(allCopy).not.toMatch(/(?<!ו)ווטסאפ/);
  });

  it("keeps provider names in English where §25 allows it", () => {
    // "English names Facebook / Webhook can remain where they refer to the
    // actual external technology/provider."
    const leadSources = contextualTourFor(
      "/dashboard/integrations/lead-sources",
    )!;
    const copy = leadSources.steps[0].body.join(" ");
    expect(copy).toContain("Facebook");
    expect(copy).toContain("Webhook");
  });
});

describe("chrome (§18, §19)", () => {
  it("uses the spec's button labels", () => {
    expect(TOUR_BUTTONS.next).toBe("הבא");
    expect(TOUR_BUTTONS.back).toBe("חזור");
    expect(TOUR_BUTTONS.skip).toBe("דלג");
    expect(TOUR_BUTTONS.disable).toBe("אל תציג לי יותר הדרכות");
  });

  it("formats progress as the spec shows it", () => {
    // §18 — "2 מתוך 5" for the second of five.
    expect(progressLabel(1, 5)).toBe("2 מתוך 5");
    expect(progressLabel(0, 6)).toBe("1 מתוך 6");
  });

  it("uses the §19 confirmation wording", () => {
    expect(DISABLE_CONFIRM.title).toBe("לבטל את ההדרכות?");
    expect(DISABLE_CONFIRM.confirm).toBe("כן, אל תציג יותר");
    expect(DISABLE_CONFIRM.cancel).toBe("חזור");
    // The promise that it can be turned back on has to be in the copy, since
    // the Help tab is what makes it true.
    expect(DISABLE_CONFIRM.description).toContain("אזור העזרה");
  });
});
