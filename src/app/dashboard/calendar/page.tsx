import { CalendarView } from "@/components/dashboard/CalendarView";
import {
  ensureDefaultCalendar,
  listCalendarEvents,
  listCalendars,
} from "@/lib/db/calendars";

export default async function CalendarPage() {
  // First visit: seed a default calendar so the user has something to put
  // events in. Subsequent loads short-circuit (the helper checks first).
  await ensureDefaultCalendar();

  const [calendars, events] = await Promise.all([
    listCalendars(),
    listCalendarEvents(),
  ]);

  return <CalendarView initialCalendars={calendars} initialEvents={events} />;
}
