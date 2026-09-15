import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONTEXTUAL_TOURS,
  DISABLE_CONFIRM,
  INITIAL_TOUR,
  STEP_BODY_MAX,
  STEP_TITLE_MAX,
  TOUR_BUTTONS,
  contextualTourFor,
  primaryLabel,
  progressLabel,
  type Tour,
} from "@/lib/walkthrough/tours";
import { targetIds } from "@/lib/walkthrough/targets";

/**
 * Dev Corrections §17–§31 — the walkthrough content and its routing, plus the
 * Spec 8 §1 rules on length and progression.
 *
 * Spec 8 §1 — two tours (§25 lead sources, §26 groups) were keyed to routes
 * that have no page, so they could never fire. The "no dead keys" tests below
 * check every tour against the real app: its route has a page, and every
 * anchor it names is rendered somewhere.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const ALL_TOURS: Tour[] = [
  INITIAL_TOUR,
  ...CONTEXTUAL_TOURS.map((e) => e.tour),
];

/** Every app source file outside the walkthrough library itself. */
function appSources(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (p !== join(ROOT, "src", "lib", "walkthrough")) walk(p);
      } else if (/\.tsx?$/.test(entry.name)) {
        out.push(readFileSync(p, "utf8"));
      }
    }
  };
  walk(join(ROOT, "src"));
  return out.join("\n");
}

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

  it("marks every sidebar step so phones open the nav drawer (Spec 8 §1.4)", () => {
    for (const step of INITIAL_TOUR.steps) {
      const [first] = targetIds(step.target);
      expect(step.surface, first).toBe(
        first?.startsWith("nav-") ? "nav" : undefined,
      );
    }
    // Screen tours anchor inside the page, never in the drawer.
    for (const entry of CONTEXTUAL_TOURS) {
      for (const step of entry.tour.steps) expect(step.surface).toBeUndefined();
    }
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

describe("contextual walkthroughs (§17 layer 2, §22, §25–§30)", () => {
  it("keeps each screen's tour short — three steps, four for contacts", () => {
    // §17: "show a small explanation relevant to that screen" — Spec 8 §1.1
    // allows 2–3 anchored steps, not a second tour. Contacts also carries §25
    // and §26, and is capped at four.
    for (const entry of CONTEXTUAL_TOURS) {
      const max = entry.tour.id === "contacts" ? 4 : 3;
      expect(entry.tour.steps.length, entry.path).toBeGreaterThanOrEqual(1);
      expect(entry.tour.steps.length, entry.path).toBeLessThanOrEqual(max);
    }
  });

  it("covers every screen the spec names", () => {
    const ids = CONTEXTUAL_TOURS.map((e) => e.tour.id).sort();
    expect(ids).toEqual(
      [
        "broadcasts", // §29
        "calendar", // §28
        "contacts", // §22, §25, §26
        "documents", // §27
        "whatsapp", // §30
      ].sort(),
    );
  });

  it("folds lead sources (§25) and groups (§26) into the contacts tour", () => {
    const contacts = contextualTourFor("/dashboard/contacts")!;
    expect(contacts.steps.map((s) => s.target)).toEqual([
      "contacts-new-row", // §22
      "contacts-view-toggle", // §22
      "contacts-groups", // §26 — the "ניהול קבוצות" button
      "contacts-lead-source", // §25 — the "חיבור מקור לידים" button
    ]);
    const [, , groups, leads] = contacts.steps.map((s) => s.body.join(" "));
    expect(groups).toContain("קבוצות");
    expect(groups).toContain("תפוצות");
    expect(leads).toContain("לידים");
  });

  it("retires the tours that were keyed to routes with no page", () => {
    const ids = CONTEXTUAL_TOURS.map((e) => e.tour.id);
    expect(ids).not.toContain("groups");
    expect(ids).not.toContain("lead-sources");
    // A stray link to either old route lands on its parent's tour, or none.
    expect(contextualTourFor("/dashboard/contacts/groups")?.id).toBe(
      "contacts",
    );
    expect(contextualTourFor("/dashboard/integrations/lead-sources")).toBeNull();
  });

  it("keys every contextual tour to a route that has a page", () => {
    for (const { path } of CONTEXTUAL_TOURS) {
      expect(
        existsSync(join(ROOT, "src", "app", ...path.split("/"), "page.tsx")),
        path,
      ).toBe(true);
    }
  });

  it("names only anchors the app actually renders", () => {
    // `data-tour="x"` in a view, or a string in the Sidebar's anchor map.
    const src = appSources();
    for (const tour of ALL_TOURS) {
      for (const step of tour.steps) {
        for (const id of targetIds(step.target)) {
          expect(src.includes(`"${id}"`), `${tour.id} → ${id}`).toBe(true);
        }
      }
    }
  });

  it("gives phones an anchor for the calendar's desktop-rail step (Spec 8 §1.4)", () => {
    const [google] = contextualTourFor("/dashboard/calendar")!.steps;
    expect(targetIds(google.target)).toEqual([
      "calendar-google",
      "calendar-google-mobile",
    ]);
  });

  it("anchors WhatsApp on the compact connect action, card as fallback", () => {
    const [connect] = contextualTourFor("/dashboard/whatsapp")!.steps;
    expect(targetIds(connect.target)).toEqual([
      "whatsapp-connect-action",
      "whatsapp-connect",
    ]);
  });

  it("walks documents from the PDF upload to the send action (Spec 8 §1.1)", () => {
    const docs = contextualTourFor("/dashboard/documents")!;
    expect(docs.steps.map((s) => s.target)).toEqual([
      "documents-new",
      "documents-send",
    ]);
    const [upload, send] = docs.steps.map((s) => s.body.join(" "));
    expect(upload).toContain("PDF");
    expect(upload).toContain("מסמך חדש");
    // §1.1 — the user must not be pushed into uploading to continue.
    expect(upload).toContain("אין צורך");
    expect(send).toContain("וואטסאפ");
    expect(send).toContain("מייל");
  });

  it("uses each anchor once per tour", () => {
    for (const tour of ALL_TOURS) {
      const targets = tour.steps.flatMap((s) => targetIds(s.target));
      expect(new Set(targets).size, tour.id).toBe(targets.length);
    }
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

describe("Spec 8 §1 — short steps, always a way forward", () => {
  it("keeps every step body to about 2–3 card lines", () => {
    // §1.3 — ≈45–50 Hebrew characters a line on a 375px phone.
    expect(STEP_BODY_MAX).toBeLessThanOrEqual(130);
    for (const tour of ALL_TOURS) {
      tour.steps.forEach((step, i) => {
        const len = step.body.join(" ").length;
        expect(len, `${tour.id}[${i}]`).toBeLessThanOrEqual(STEP_BODY_MAX);
      });
    }
  });

  it("keeps every title to one line", () => {
    for (const tour of ALL_TOURS) {
      tour.steps.forEach((step, i) => {
        expect((step.title ?? "").length, `${tour.id}[${i}]`).toBeLessThanOrEqual(
          STEP_TITLE_MAX,
        );
      });
    }
  });

  it('shows "הבא" on every step but the last', () => {
    for (const tour of ALL_TOURS) {
      const last = tour.steps.length - 1;
      tour.steps.forEach((step, i) => {
        const label = primaryLabel(tour, i);
        if (i < last) expect(label, `${tour.id}[${i}]`).toBe("הבא");
        else expect(label).toBe(step.cta ?? "סיום");
      });
    }
  });

  it("only puts a CTA on a tour's final step", () => {
    for (const tour of ALL_TOURS) {
      for (const step of tour.steps.slice(0, -1)) {
        expect(step.cta, tour.id).toBeUndefined();
      }
    }
  });

  it("never lets a CTA replace הבא on a non-final step", () => {
    const tour: Tour = {
      id: "t",
      steps: [{ body: ["א"], cta: "בואו ננסה" }, { body: ["ב"] }],
    };
    expect(primaryLabel(tour, 0)).toBe(TOUR_BUTTONS.next);
    expect(primaryLabel(tour, 1)).toBe(TOUR_BUTTONS.done);
  });
});

describe("terminology", () => {
  const allCopy = () =>
    ALL_TOURS.flatMap((t) => t.steps)
      .flatMap((s) => [s.title ?? "", ...s.body])
      .join(" ");

  it("says קנבן, never Kanban (§22)", () => {
    expect(allCopy()).not.toMatch(/kanban/i);
    expect(allCopy()).toContain("קנבן");
  });

  it("spells WhatsApp as וואטסאפ throughout (§38)", () => {
    expect(allCopy()).toContain("וואטסאפ");
    // The wrong spelling is the correct one minus its alef.
    expect(allCopy()).not.toMatch(/(?<!ו)ווטסאפ/);
  });

  it("keeps provider names in English where §25 allows it", () => {
    // "English names Facebook / Webhook can remain where they refer to the
    // actual external technology/provider."
    const leadSources = contextualTourFor("/dashboard/contacts")!.steps.find(
      (s) => s.target === "contacts-lead-source",
    )!;
    const copy = leadSources.body.join(" ");
    expect(copy).toContain("Facebook");
    expect(copy).toContain("Webhook");
  });
});

describe("chrome (§18, §19)", () => {
  it("uses the spec's button labels", () => {
    expect(TOUR_BUTTONS.next).toBe("הבא");
    expect(TOUR_BUTTONS.back).toBe("חזור");
    expect(TOUR_BUTTONS.skip).toBe("דלג");
    expect(TOUR_BUTTONS.done).toBe("סיום");
    expect(TOUR_BUTTONS.disable).toBe("אל תציג לי יותר הדרכות");
    // Spec 8 §1.2 — the chip a tour collapses into.
    expect(TOUR_BUTTONS.resume).toBe("המשך הדרכה");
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

  it("addresses the user in the plural, like the rest of the copy", () => {
    // Spec 8 §1.3 — it said "כשתיכנס" (masculine singular).
    expect(DISABLE_CONFIRM.description).toContain("כשתיכנסו");
    expect(DISABLE_CONFIRM.description).not.toMatch(/כשתיכנס(?!ו)/);
  });
});
