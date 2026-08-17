import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT,
  stageCustomRange,
} from "@/lib/dates/custom-range";

/**
 * Client report (2026-08-14): "customized is not working well here. also for
 * dashboard of system."
 *
 * Both pickers pre-filled the two date fields from the outgoing preset and
 * applied the range as soon as both ends were non-empty — which was already
 * true before the user touched anything. So the FIRST date picked applied
 * immediately, pairing the new start with the old preset's end.
 *
 * The CRM dashboard's copy had no ordering guard either: a start later than the
 * inherited end produced an inverted range that matched no rows, rendering an
 * empty dashboard with nothing on screen to explain why.
 *
 * The logic was wrong in two files independently, which is why it now lives in
 * one and is pinned here.
 */

describe("stageCustomRange — the reported bug", () => {
  it("does not apply anything on the first pick from an empty draft", () => {
    // The whole fix: entering custom mode blanks the draft, so one date is
    // never enough to trigger a fetch.
    const res = stageCustomRange(EMPTY_DRAFT, { from: "2026-01-01" });
    expect(res.apply).toBeNull();
    expect(res.draft).toEqual({ from: "2026-01-01", to: "" });
  });

  it("does not apply when only the second field is filled first", () => {
    const res = stageCustomRange(EMPTY_DRAFT, { to: "2026-03-01" });
    expect(res.apply).toBeNull();
  });

  it("applies once the user has supplied both ends", () => {
    const first = stageCustomRange(EMPTY_DRAFT, { from: "2026-01-01" });
    const second = stageCustomRange(first.draft, { to: "2026-03-01" });
    expect(second.apply).toEqual({ from: "2026-01-01", to: "2026-03-01" });
  });
});

describe("stageCustomRange — ordering", () => {
  it("swaps a backwards range rather than applying one that matches nothing", () => {
    // The CRM dashboard had no guard here at all; an inverted range returned
    // no rows and looked like a broken dashboard.
    const first = stageCustomRange(EMPTY_DRAFT, { from: "2026-06-01" });
    const second = stageCustomRange(first.draft, { to: "2026-02-01" });
    expect(second.apply).toEqual({ from: "2026-02-01", to: "2026-06-01" });
  });

  it("leaves the fields showing what the user actually picked", () => {
    // Only the APPLIED range is reordered. Rewriting the inputs under the
    // user's cursor would make the picker feel like it fought them.
    const first = stageCustomRange(EMPTY_DRAFT, { from: "2026-06-01" });
    const second = stageCustomRange(first.draft, { to: "2026-02-01" });
    expect(second.draft).toEqual({ from: "2026-06-01", to: "2026-02-01" });
  });

  it("treats a single-day range as valid", () => {
    const first = stageCustomRange(EMPTY_DRAFT, { from: "2026-05-05" });
    const second = stageCustomRange(first.draft, { to: "2026-05-05" });
    expect(second.apply).toEqual({ from: "2026-05-05", to: "2026-05-05" });
  });
});

describe("stageCustomRange — adjusting an already-applied range", () => {
  it("re-applies immediately when one end of a complete range is changed", () => {
    // Once a custom range exists, both fields are legitimately populated and
    // nudging one end SHOULD take effect — that is adjusting, not composing.
    const existing = { from: "2026-01-01", to: "2026-03-01" };
    const res = stageCustomRange(existing, { to: "2026-04-01" });
    expect(res.apply).toEqual({ from: "2026-01-01", to: "2026-04-01" });
  });

  it("does not apply when an end is cleared", () => {
    const existing = { from: "2026-01-01", to: "2026-03-01" };
    const res = stageCustomRange(existing, { from: "" });
    expect(res.apply).toBeNull();
  });
});
