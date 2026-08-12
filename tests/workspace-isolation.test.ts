import { describe, expect, it } from "vitest";
import {
  isGoogleSourced,
  withoutGoogleData,
} from "@/lib/ai/workspace-isolation";

/**
 * Google Workspace Limited Use — data isolation for the AI layer.
 *
 * Label's published privacy policy states that Google user data is NEVER
 * transferred to AI model providers, and the Google Workspace API User Data
 * and Developer Policy requires the same of an app holding read scopes.
 *
 * `calendar_events` mixes locally-created events with rows synced from Google
 * Calendar and Google Tasks, so every payload bound for a model provider has
 * to be filtered. These tests exist because the guarantee is a compliance
 * commitment, not a preference: a regression here silently breaks a promise
 * made to both users and Google.
 */

const local = (over = {}) => ({ id: "l1", source: "local" as const, ...over });
const google = (over = {}) => ({ id: "g1", source: "google" as const, ...over });

describe("isGoogleSourced", () => {
  it("identifies a Google-synced row", () => {
    expect(isGoogleSourced(google())).toBe(true);
  });

  it("does not flag a locally-created row", () => {
    expect(isGoogleSourced(local())).toBe(false);
  });

  it("treats a missing source as local, matching the column default", () => {
    // Rows predating the `source` column are CRM-created, never Google.
    expect(isGoogleSourced({})).toBe(false);
    expect(isGoogleSourced({ source: null })).toBe(false);
  });
});

describe("withoutGoogleData", () => {
  it("removes Google-sourced records", () => {
    const out = withoutGoogleData([local(), google(), local({ id: "l2" })]);
    expect(out.map((e) => e.id)).toEqual(["l1", "l2"]);
  });

  it("drops the record entirely rather than blanking its fields", () => {
    // Redaction would still leak the existence, timing and count of a user's
    // Google meetings. Only removal satisfies "never transferred".
    const out = withoutGoogleData([
      google({ title: "Board meeting", startsAt: "2026-01-01T10:00:00Z" }),
    ]);
    expect(out).toHaveLength(0);
    expect(JSON.stringify(out)).not.toContain("Board meeting");
  });

  it("returns nothing when every record came from Google", () => {
    expect(withoutGoogleData([google(), google({ id: "g2" })])).toEqual([]);
  });

  it("passes a purely local set through untouched", () => {
    const rows = [local(), local({ id: "l2" })];
    expect(withoutGoogleData(rows)).toEqual(rows);
  });

  it("handles an empty list", () => {
    expect(withoutGoogleData([])).toEqual([]);
  });
});
