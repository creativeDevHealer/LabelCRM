import { AssistantView } from "@/components/dashboard/AssistantView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listCalendarEvents } from "@/lib/db/calendars";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";
import { loadAssistantChatHistory } from "@/lib/db/assistant-chat";
import { eventsOnDay } from "@/lib/db/calendar-types";

export default async function AssistantPage() {
  const canRead = await billingReadAllowed();
  const [events, tasks, profile, chatHistory] = canRead
    ? await Promise.all([
        listCalendarEvents(),
        listTasks(),
        getCurrentProfile(),
        loadAssistantChatHistory(),
      ])
    : [[], [], await getCurrentProfile(), []];
  // Today's meetings — feed through the calendar's `eventsOnDay` so
  // recurring events expand naturally.
  const today = new Date();
  const todayEvents = eventsOnDay(events, today)
    .slice()
    .sort(
      (a, b) =>
        new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
    );
  // Urgent tasks = open + due soon. "Soon" = today or earlier (overdue),
  // sorted by due date ascending so the most pressing items appear first.
  const todayMidnight = new Date(today);
  todayMidnight.setHours(23, 59, 59, 999);
  const urgentTasks = tasks
    .filter((t) => t.status !== "הושלם" && t.status !== "בוטל")
    .filter((t) => {
      if (!t.dueDate) return false;
      return new Date(t.dueDate).getTime() <= todayMidnight.getTime();
    })
    .sort(
      (a, b) =>
        new Date(a.dueDate ?? 0).getTime() -
        new Date(b.dueDate ?? 0).getTime(),
    );

  const firstName =
    profile?.full_name?.trim().split(/\s+/)[0] ?? "";
  return (
    <AssistantView
      todayEvents={todayEvents}
      urgentTasks={urgentTasks}
      firstName={firstName}
      initialChatHistory={chatHistory}
    />
  );
}
