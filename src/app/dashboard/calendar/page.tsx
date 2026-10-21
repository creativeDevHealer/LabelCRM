import { CalendarView } from "@/components/dashboard/CalendarView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  ensureDefaultCalendar,
  listCalendarEvents,
  listCalendars,
} from "@/lib/db/calendars";
import { listContacts } from "@/lib/db/contacts";

export default async function CalendarPage() {
  // Spec 8 §21 — one parallel round. The page used to run
  // `ensureDefaultCalendar()` (itself a calendars read) BEFORE the fan-out and
  // then read the calendars again inside it: two serial rounds and a
  // duplicate query on every visit. Now the one calendars read decides whether
  // the first-visit bootstrap is needed at all. The lists gate themselves;
  // `canRead` is only needed so a team without read access (whose calendars
  // read comes back empty) never gets a calendar created for it.
  const [canRead, listed, events, contacts] = await Promise.all([
    billingReadAllowed(),
    listCalendars(),
    listCalendarEvents(),
    listContacts(),
  ]);

  let calendars = listed;
  if (canRead && calendars.length === 0) {
    // First visit only. ensureDefaultCalendar re-checks before creating.
    await ensureDefaultCalendar();
    calendars = await listCalendars();
  }

  return (
    <>
      {/* QA BUG-012 — the screen had no h1. Visually hidden: the calendar's
          own toolbar is the visible title, and an extra row would cost the
          grid height. `sr-only` is absolutely positioned, so it never takes
          part in the view's flex layout. */}
      <h1 className="sr-only">יומן פגישות</h1>
      <CalendarView
        initialCalendars={calendars}
        initialEvents={events}
        contacts={contacts}
      />
    </>
  );
}
