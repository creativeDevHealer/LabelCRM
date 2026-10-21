"use client";

import * as React from "react";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task } from "@/lib/db/task-types";
import { AssistantSidebar } from "@/components/dashboard/assistant/AssistantSidebar";
import { AssistantChat } from "@/components/dashboard/assistant/AssistantChat";
import type { ChatTurn } from "@/lib/ai/assistant-types";

/**
 * /dashboard/assistant — Label.AI personal data agent.
 *
 * Layout, reading right-to-left in RTL:
 *   - Visual right (RTL start): chat surface with the empty-state hero,
 *     quick-action pills, message list, and input bar.
 *   - Visual left (RTL end):    sidebar with today's meetings + urgent
 *     tasks, providing live context the assistant could act on.
 *
 * DOM order matches that order so RTL flex places each block in the
 * right slot.
 */
export function AssistantView({
  todayEvents,
  urgentTasks,
  firstName,
  initialChatHistory = [],
}: {
  todayEvents: CalendarEvent[];
  urgentTasks: Task[];
  firstName: string;
  initialChatHistory?: ChatTurn[];
}) {
  return (
    <div
      dir="rtl"
      className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--color-bg-soft)]/40 p-4 sm:p-6 xl:flex-row xl:gap-6 xl:overflow-visible"
    >
      {/* QA BUG-012 — page heading for screen readers. The visible greeting
          is an h2 that only exists while the chat is empty, so the page had
          no h1 at all. */}
      <h1 className="sr-only">העוזר האישי</h1>
      <AssistantChat
        firstName={firstName}
        initialHistory={initialChatHistory}
      />
      <AssistantSidebar events={todayEvents} tasks={urgentTasks} />
    </div>
  );
}
