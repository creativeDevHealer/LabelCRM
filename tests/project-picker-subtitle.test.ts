import { describe, expect, it } from "vitest";
import {
  projectPickerSubtitle,
  type Pipeline,
  type PipelineItem,
} from "@/lib/db/pipeline-types";

/**
 * Client report (2026-08-12): in the drawer's "צרף פרויקט קיים" list, projects
 * showed as bare titles with a raw stage key under them — "test1 / new_lead",
 * "test2 / follow_up" — so there was no way to tell which board each came from.
 *
 * The subtitle now carries "board · stage label".
 */

const board = (id: string, name: string, stages: { key: string; label: string }[]): Pipeline =>
  ({
    id,
    name,
    description: "",
    stages: stages.map((s) => ({ ...s, color: "#000" })),
    fieldDefs: [],
    position: 0,
    createdAt: "",
  }) as Pipeline;

const BOARDS = [
  board("b1", "לידים כלליים", [{ key: "new_lead", label: "ליד חדש" }]),
  board("b2", "SECOND", [{ key: "follow_up", label: "מעקב" }]),
];

const item = (pipelineId: string, stageKey: string) =>
  ({ pipelineId, stageKey }) as Pick<PipelineItem, "pipelineId" | "stageKey">;

describe("projectPickerSubtitle", () => {
  it("names the board so same-named projects can be told apart", () => {
    expect(projectPickerSubtitle(item("b2", "follow_up"), BOARDS)).toContain(
      "SECOND",
    );
    expect(projectPickerSubtitle(item("b1", "new_lead"), BOARDS)).toContain(
      "לידים כלליים",
    );
  });

  it("shows the stage LABEL, not its internal key", () => {
    // "follow_up" is an identifier; it is not Hebrew and is not what the board
    // calls that column.
    const s = projectPickerSubtitle(item("b2", "follow_up"), BOARDS);
    expect(s).toContain("מעקב");
    expect(s).not.toContain("follow_up");
  });

  it("combines both as 'board · stage'", () => {
    expect(projectPickerSubtitle(item("b1", "new_lead"), BOARDS)).toBe(
      "לידים כלליים · ליד חדש",
    );
  });

  it("falls back to the raw key when the board is unknown", () => {
    // Better a key than nothing — the row still says something about itself.
    expect(projectPickerSubtitle(item("gone", "follow_up"), BOARDS)).toBe(
      "follow_up",
    );
  });

  it("omits an unknown stage rather than printing undefined", () => {
    expect(projectPickerSubtitle(item("b1", ""), BOARDS)).toBe("לידים כלליים");
  });

  it("returns an empty string when nothing is known", () => {
    // The caller renders no subtitle line at all in this case.
    expect(projectPickerSubtitle(item("", ""), [])).toBe("");
  });
});
