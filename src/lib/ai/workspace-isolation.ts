/**
 * Google Workspace data isolation for the AI layer.
 *
 * WHY THIS EXISTS
 * Label's published privacy policy states, in both languages, that Google user
 * data is **never** transferred to AI model providers, and that AI-assistant
 * processing never involves Google user data. That promise is also what the
 * Google Workspace API User Data and Developer Policy ("Limited Use") requires
 * of an app holding read scopes.
 *
 * The code did not honour it. `calendar_events` holds BOTH locally-created
 * events and events synced from Google Calendar / Google Tasks
 * (`source === "google"`), and two AI paths read that table wholesale:
 *
 *   · the assistant's `meetings_list` tool, which sent event titles, times and
 *     locations to the model, and
 *   · the dashboard-insights metric `upcomingMeetings`, a count derived partly
 *     from Google-synced rows. Limited Use covers "raw, aggregated, or derived"
 *     data, so a derived count is in scope too.
 *
 * THE RULE
 * Anything leaving the system toward a third-party model provider passes
 * through here first. Google-sourced rows are dropped — not redacted, not
 * summarised — so there is a single, auditable choke point rather than a rule
 * each future tool has to remember.
 *
 * This deliberately makes the assistant blind to Google-synced meetings. That
 * is the intended trade: the isolation guarantee is worth more than the
 * assistant being able to list a meeting the user can already see in their own
 * calendar. It also means the assistant can never delete a Google-synced event,
 * because it can never learn its id.
 *
 * SCOPE NOTE — Gmail is not a concern here: Label holds `gmail.send` only. It
 * has no read access to any mailbox, so no Gmail content exists in the system
 * to leak. Calendar (`calendar.events`, `calendar.calendarlist`) and Tasks
 * (`tasks`) are the only readable Workspace sources, and both land in
 * `calendar_events`.
 */

/** The minimum shape needed to tell a Google-synced row from a local one. */
type SourcedEvent = { source?: "local" | "google" | null };

/** True when this row originated in the user's Google account. */
export function isGoogleSourced(event: SourcedEvent): boolean {
  return event.source === "google";
}

/**
 * Strip Google-sourced records from anything bound for a model provider.
 *
 * Call this at the boundary — immediately before data is handed to the AI —
 * rather than deep in a query, so the filtering is visible at the point where
 * the guarantee is made.
 */
export function withoutGoogleData<T extends SourcedEvent>(events: T[]): T[] {
  return events.filter((e) => !isGoogleSourced(e));
}
