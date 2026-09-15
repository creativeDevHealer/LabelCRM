/**
 * Lee §6 — the relation chips on a contact's kanban card: open tasks, linked
 * projects and meetings.
 *
 * Spec 8 §21 — built from light inputs instead of every task and project in
 * the team: open-task and meeting counts come counted from the server, and
 * projects from the link rows the contacts page already holds for its
 * "פרויקטים מקושרים" column (so linking a project in the table updates the
 * card's count at once).
 */
export type ContactRelationCounts = {
  tasks: number;
  projects: number;
  meetings: number;
};

export function buildContactRelationCounts(
  openTaskCounts: Readonly<Record<string, number>>,
  projects: readonly { contactId: string | null }[],
  meetingCounts: Readonly<Record<string, number>>,
): Record<string, ContactRelationCounts> {
  const map: Record<string, ContactRelationCounts> = {};
  const at = (id: string) =>
    (map[id] ??= { tasks: 0, projects: 0, meetings: 0 });
  for (const [id, count] of Object.entries(openTaskCounts)) {
    if (count > 0) at(id).tasks = count;
  }
  for (const p of projects) {
    if (p.contactId) at(p.contactId).projects += 1;
  }
  for (const [id, count] of Object.entries(meetingCounts)) {
    if (count > 0) at(id).meetings = count;
  }
  return map;
}
