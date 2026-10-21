import { describe, expect, it } from "vitest";
import {
  isMyContactRow,
  isMyEvent,
  isMyPipelineItem,
  isMyTask,
  normalizeSlice,
  rowOwnerOf,
  tagRowOwner,
} from "@/lib/dashboard/personal-slice";

/** Personal AI insights — which rows of the team's data are "mine". */

const me = normalizeSlice({
  userId: "u1",
  memberIds: ["m1"],
  names: ["  דנה  כהן "],
  emails: ["Dana@Example.com"],
});

describe("pipeline items", () => {
  it("assigned by roster id", () => {
    expect(isMyPipelineItem({ assigneeId: "m1", assignee: "", createdBy: "x" }, me)).toBe(true);
    expect(isMyPipelineItem({ assigneeId: "m2", assignee: "דנה כהן", createdBy: "u1" }, me)).toBe(
      false,
    );
  });
  it("assigned by name when there's no id", () => {
    expect(isMyPipelineItem({ assigneeId: null, assignee: "דנה כהן", createdBy: "x" }, me)).toBe(
      true,
    );
    expect(isMyPipelineItem({ assigneeId: null, assignee: "אבי", createdBy: "u1" }, me)).toBe(false);
  });
  it("unassigned rows count for their creator only", () => {
    expect(isMyPipelineItem({ assigneeId: null, assignee: " ", createdBy: "u1" }, me)).toBe(true);
    expect(isMyPipelineItem({ assigneeId: null, assignee: "", createdBy: "u2" }, me)).toBe(false);
  });
});

describe("tasks", () => {
  it("assignee name, case/space-insensitive", () => {
    expect(isMyTask({ assignee: "דנה   כהן" }, me)).toBe(true);
    expect(isMyTask({ assignee: "אבי" }, me)).toBe(false);
  });
  it("unassigned tasks count for their creator (tagged owner)", () => {
    expect(isMyTask(tagRowOwner({ assignee: "" }, "u1"), me)).toBe(true);
    expect(isMyTask(tagRowOwner({ assignee: "" }, "u2"), me)).toBe(false);
    expect(isMyTask({ assignee: "" }, me)).toBe(false); // untagged fallback read
  });
});

describe("events", () => {
  it("own rows or listed as participant", () => {
    expect(isMyEvent(tagRowOwner({ participants: [] }, "u1"), me)).toBe(true);
    expect(isMyEvent(tagRowOwner({ participants: ["dana@example.com"] }, "u2"), me)).toBe(true);
    expect(isMyEvent(tagRowOwner({ participants: ["אבי"] }, "u2"), me)).toBe(false);
  });
});

describe("contacts", () => {
  it("created by me", () => {
    expect(isMyContactRow({ user_id: "u1" }, me)).toBe(true);
    expect(isMyContactRow({ user_id: "owner" }, me)).toBe(false);
    expect(isMyContactRow({}, me)).toBe(false);
  });
});

describe("owner tag", () => {
  it("is invisible to JSON", () => {
    const t = tagRowOwner({ id: "1" }, "u1");
    expect(JSON.stringify(t)).toBe('{"id":"1"}');
    expect(rowOwnerOf(t)).toBe("u1");
  });
});
