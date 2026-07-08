import { CalendarView } from "@/components/dashboard/CalendarView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  ensureDefaultCalendar,
  listCalendarEvents,
  listCalendars,
} from "@/lib/db/calendars";
import { listContacts } from "@/lib/db/contacts";

export default async function CalendarPage() {
  const canRead = await billingReadAllowed();
  if (canRead) {
    await ensureDefaultCalendar();
  }

  const [calendars, events, contacts] = canRead
    ? await Promise.all([
        listCalendars(),
        listCalendarEvents(),
        listContacts(),
      ])
    : [[], [], []];

  return (
    <CalendarView
      initialCalendars={calendars}
      initialEvents={events}
      contacts={contacts}
    />
  );
}
