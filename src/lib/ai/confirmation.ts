/**
 * Spec 16.3 — code-level gate for mutating CRM tool calls.
 * The model must pass `userConfirmed: true` after explicit user approval.
 */

export const MUTATING_TOOLS = new Set([
  "tasks_create",
  "tasks_update",
  "tasks_delete",
  "pipelines_create_item",
  "pipelines_update_item",
  "pipelines_delete_item",
  "meetings_create",
  "meetings_delete",
  "contacts_create",
  // Its schema always asked for userConfirmed, but it was missing here, so the
  // server ran contact edits the user never approved.
  "contacts_update",
  "contacts_create_note",
  "documents_create",
  "documents_send_for_signature",
  "system_create_self_notification",
]);

export function isMutatingTool(name: string): boolean {
  return MUTATING_TOOLS.has(name);
}

export function stripConfirmationArg(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const { userConfirmed: _ignored, ...rest } = args;
  return rest;
}

export function assertUserConfirmed(
  toolName: string,
  args: Record<string, unknown>,
):
  | { ok: true }
  | { ok: false; result: unknown; summary: string } {
  if (!isMutatingTool(toolName)) return { ok: true };
  if (args.userConfirmed === true) return { ok: true };
  return {
    ok: false,
    result: {
      error: "confirmation_required",
      message:
        "פעולה זו משנה נתונים ב-CRM. יש לקבל אישור מפורש מהמשתמש (כן/המשך) ואז לקרוא שוב עם userConfirmed: true.",
      tool: toolName,
      pendingArgs: stripConfirmationArg(args),
    },
    summary: "נדרש אישור משתמש לפני ביצוע הפעולה",
  };
}
