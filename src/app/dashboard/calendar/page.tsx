import { CalendarView } from "@/components/dashboard/CalendarView";
import {
  ensureDefaultCalendar,
  listCalendarEvents,
  listCalendars,
} from "@/lib/db/calendars";
import { listContacts } from "@/lib/db/contacts";

export default async function CalendarPage() {
  // First visit: seed a default calendar so the user has something to put
  // events in. Subsequent loads short-circuit (the helper checks first).
  await ensureDefaultCalendar();

  // Contacts are loaded alongside events/calendars so the new-event
  // dialog's participants picker can suggest internal contacts in
  // addition to accepting free-text emails.
  const [calendars, events, contacts] = await Promise.all([
    listCalendars(),
    listCalendarEvents(),
    listContacts(),
  ]);

  return (
    <CalendarView
      initialCalendars={calendars}
      initialEvents={events}
      contacts={contacts}
    />
  );
}
