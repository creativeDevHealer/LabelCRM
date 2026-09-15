import { AssistantView } from "@/components/dashboard/AssistantView";
import { listCalendarEventsAround } from "@/lib/db/calendars";
import { listOpenDatedTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";
import { loadAssistantChatHistory } from "@/lib/db/assistant-chat";
import { meetingsOnDay, urgentTasks } from "@/lib/assistant-sidebar";

export default async function AssistantPage() {
  const today = new Date();
  // Spec 8 §21 — the side rail shows today's meetings and the open tasks due
  // by today, but this page used to read EVERY event and EVERY task the team
  // has (paged, that is several requests on a large team) to find them. Both
  // reads are now narrowed in SQL to a superset of what the rail can show; the
  // exact rules below are unchanged. The billing await that used to run first
  // is gone too — every read here gates itself.
  const [events, tasks, profile, chatHistory] = await Promise.all([
    listCalendarEventsAround(today),
    listOpenDatedTasks(),
    getCurrentProfile(),
    loadAssistantChatHistory(),
  ]);

  const firstName =
    profile?.full_name?.trim().split(/\s+/)[0] ?? "";
  return (
    <AssistantView
      // Today's meetings, recurring events expanded, earliest first.
      todayEvents={meetingsOnDay(events, today)}
      // Open + due today or overdue, most pressing first.
      urgentTasks={urgentTasks(tasks, today)}
      firstName={firstName}
      initialChatHistory={chatHistory}
    />
  );
}
