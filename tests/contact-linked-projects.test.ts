import { describe, expect, it } from "vitest";
import type { PipelineItem } from "@/lib/db/pipeline-types";
import type { ProjectOption } from "@/components/dashboard/LinkedProjectsCell";

/**
 * Client request (2026-08-12): pick a project for a contact directly in the
 * contacts table.
 *
 * "פרויקטים מקושרים" used to be a free-text column stored on the contact, with
 * no relationship to `pipeline_items.contact_id` — the link the rest of the app
 * reads. So a contact with a real project showed "-", and typing a name linked
 * nothing. The column is now a picker that writes the real relationship.
 *
 * These pin the two pure pieces behind it: how options are derived, and what a
 * toggle resolves to.
 */

/** Mirrors the `projectOptions` memo in ContactsView. */
function projectOptions(
  projects: Pick<PipelineItem, "id" | "title" | "contactId" | "pipelineId">[],
  contacts: { id: string; fullName: string }[],
  pipelines: { id: string; name: string }[] = [],
): ProjectOption[] {
  const nameById = new Map(contacts.map((c) => [c.id, c.fullName]));
  const boardById = new Map(pipelines.map((p) => [p.id, p.name]));
  return projects
    .filter((p) => p.title?.trim())
    .map((p) => ({
      id: p.id,
      title: p.title.trim(),
      contactId: p.contactId ?? null,
      contactName: p.contactId ? nameById.get(p.contactId) : undefined,
      pipelineName: boardById.get(p.pipelineId),
    }));
}

/** Mirrors the toggle in LinkedProjectsCell: linked → unlink, else link. */
const nextContactIdFor = (option: ProjectOption, contactId: string) =>
  option.contactId === contactId ? null : contactId;

const project = (
  id: string,
  title: string,
  contactId: string | null = null,
  pipelineId = "b1",
): Pick<PipelineItem, "id" | "title" | "contactId" | "pipelineId"> =>
  ({ id, title, contactId, pipelineId }) as Pick<
    PipelineItem,
    "id" | "title" | "contactId" | "pipelineId"
  >;

const BOARDS = [
  { id: "b1", name: "לידים כלליים" },
  { id: "b2", name: "SECOND" },
];

const CONTACTS = [
  { id: "c1", fullName: "דנה כהן" },
  { id: "c2", fullName: "משה לוי" },
];

describe("projectOptions", () => {
  it("offers every project, not only the linked ones", () => {
    // The whole point of a picker: unlinked projects must be selectable.
    const opts = projectOptions(
      [project("p1", "הרצליה", "c1"), project("p2", "תל אביב")],
      CONTACTS,
    );
    expect(opts.map((o) => o.id)).toEqual(["p1", "p2"]);
  });

  it("names the contact a project is already attached to", () => {
    // Re-assigning is allowed, but it should be an informed choice rather than
    // silently taking someone else's project.
    const [opt] = projectOptions([project("p1", "הרצליה", "c2")], CONTACTS);
    expect(opt.contactName).toBe("משה לוי");
  });

  it("leaves the owner name undefined for an unassigned project", () => {
    const [opt] = projectOptions([project("p1", "הרצליה")], CONTACTS);
    expect(opt.contactId).toBeNull();
    expect(opt.contactName).toBeUndefined();
  });

  it("names the board each project lives on", () => {
    // Client report: two boards each held a "testN" project, and the menu
    // showed bare titles with no way to tell them apart.
    const opts = projectOptions(
      [project("p1", "test1", null, "b2"), project("p2", "test2", null, "b1")],
      CONTACTS,
      BOARDS,
    );
    expect(opts.map((o) => o.pipelineName)).toEqual([
      "SECOND",
      "לידים כלליים",
    ]);
  });

  it("leaves the board name undefined when the board is unknown", () => {
    // A filtered/stale board list must not crash the option list.
    const [opt] = projectOptions(
      [project("p1", "test1", null, "gone")],
      CONTACTS,
      BOARDS,
    );
    expect(opt.pipelineName).toBeUndefined();
  });

  it("skips items with no title so the menu has no blank rows", () => {
    expect(projectOptions([project("p1", "   ")], CONTACTS)).toEqual([]);
  });

  it("tolerates a link to a contact missing from the current list", () => {
    // Filters can narrow the visible contacts; the option must still render.
    const [opt] = projectOptions([project("p1", "הרצליה", "gone")], CONTACTS);
    expect(opt.contactName).toBeUndefined();
    expect(opt.contactId).toBe("gone");
  });
});

describe("toggle semantics", () => {
  const opt = (contactId: string | null): ProjectOption => ({
    id: "p1",
    title: "הרצליה",
    contactId,
  });

  it("links an unassigned project to this contact", () => {
    expect(nextContactIdFor(opt(null), "c1")).toBe("c1");
  });

  it("unlinks when the project is already this contact's", () => {
    expect(nextContactIdFor(opt("c1"), "c1")).toBeNull();
  });

  it("re-assigns a project owned by someone else", () => {
    // Not a no-op and not an unlink — clicking it moves the project here.
    expect(nextContactIdFor(opt("c2"), "c1")).toBe("c1");
  });
});
