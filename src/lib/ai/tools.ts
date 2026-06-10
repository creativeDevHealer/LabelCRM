/**
 * Spec 16 — CRM Tool Registry for the AI assistant.
 *
 * Each tool is:
 *   1. A JSON-schema declaration the OpenAI model sees in `tools[]`
 *   2. A server-side executor that the action loop invokes when the
 *      model emits a `tool_call` for it
 *
 * Naming convention: `<domain>.<action>` (e.g. `tasks.create`).
 *
 * READ tools are safe to run without confirmation — they only
 * surface data. WRITE tools (anything that mutates the DB) carry a
 * `mutates: true` flag; the system prompt instructs the model to
 * ALWAYS describe + confirm before invoking them.
 */

import type { ChatCompletionTool } from "openai/resources/index";

import { listTasks, createTask, updateTask } from "@/lib/db/tasks";
import {
  listPipelineItems,
  listPipelines,
  createPipelineItem,
  updatePipelineItem,
} from "@/lib/db/pipelines";
import { listCalendarEvents, listCalendars } from "@/lib/db/calendars";
import { createCalendarEvent } from "@/lib/db/calendars";
import { listContacts } from "@/lib/db/contacts";
import { createContactActivity } from "@/lib/db/contact-children";
import { listDocuments } from "@/lib/db/documents";
import { createNotification } from "@/lib/db/notifications";
import { createClient } from "@/lib/supabase/server";
import {
  stageLifecycleCategory,
  type Pipeline,
} from "@/lib/db/pipeline-types";

/* ===========================================================================
 * Type contracts
 * ========================================================================= */

export type ToolCallResult = {
  /** JSON-safe payload returned to the model. Becomes the `content`
   *  of the tool message in the next turn. */
  result: unknown;
  /** Human-summary the UI shows in the chat as a "tool ran" chip. */
  summary: string;
  /** True iff the tool mutated DB state. UI marks the corresponding
   *  message with a "performed action" badge. */
  mutated: boolean;
};

/* ===========================================================================
 * Tool definitions — passed to OpenAI in `tools: [...]`
 * ========================================================================= */

export const CRM_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "tasks.list",
      description:
        "List tasks. Use for queries like 'what tasks do I have', 'show me overdue tasks', 'tasks due today'. Returns id, title, status, priority, due date, assignee, linked entity.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            description:
              "Filter by status: 'open' (active tasks: status not 'הושלם' / 'בוטל'), 'done' (only completed), or 'all'. Default 'open'.",
            enum: ["open", "done", "all"],
          },
          due: {
            type: "string",
            description:
              "Filter by due date: 'overdue' (past due), 'today', 'this_week', or 'all'. Default 'all'.",
            enum: ["overdue", "today", "this_week", "all"],
          },
          limit: { type: "number", description: "Max results. Default 20." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tasks.create",
      description:
        "Create a new task. MUTATING. Always confirm with the user first by describing the title + due date + assignee.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          dueDate: {
            type: "string",
            description: "ISO yyyy-mm-dd. If omitted, no due date.",
          },
          priority: {
            type: "string",
            enum: ["קריטית", "גבוהה", "בינונית", "נמוכה"],
          },
          assignee: { type: "string", description: "Free-text name." },
          linkedContactId: {
            type: "string",
            description: "Optional contact id to link to.",
          },
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tasks.update",
      description:
        "Update an existing task (status change, reschedule, reassign, edit title/desc). MUTATING. Always confirm with the user first.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Task id." },
          title: { type: "string" },
          description: { type: "string" },
          dueDate: { type: "string", description: "ISO yyyy-mm-dd." },
          status: {
            type: "string",
            enum: ["פתוח", "בתהליך", "הושלם", "בוטל"],
          },
          priority: {
            type: "string",
            enum: ["קריטית", "גבוהה", "בינונית", "נמוכה"],
          },
          assignee: { type: "string" },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines.list_items",
      description:
        "List pipeline (process) items / opportunities. Use for 'show me opportunities', 'what's in my pipeline', 'open deals'. Returns id, title, status (stage label), pipeline, value, assignee, contact.",
      parameters: {
        type: "object",
        properties: {
          state: {
            type: "string",
            description:
              "'active' (in_progress/start/on_hold), 'won' (success), 'lost' (failure), or 'all'.",
            enum: ["active", "won", "lost", "all"],
          },
          assignee: {
            type: "string",
            description: "Free-text assignee name to filter by.",
          },
          contact: {
            type: "string",
            description: "Free-text contact name to filter by.",
          },
          limit: { type: "number", description: "Max results. Default 20." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines.create_item",
      description:
        "Create a new pipeline (process) item / opportunity. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          pipelineId: {
            type: "string",
            description:
              "Which pipeline to create in. If omitted, uses the first available pipeline.",
          },
          stageKey: {
            type: "string",
            description:
              "Which stage key to start in. If omitted, uses the first stage of the chosen pipeline.",
          },
          contactName: { type: "string" },
          contactPhone: { type: "string" },
          contactEmail: { type: "string" },
          valueAmount: { type: "number" },
          assignee: { type: "string" },
          source: { type: "string" },
          priority: {
            type: "string",
            enum: ["קריטית", "גבוהה", "בינונית", "נמוכה"],
          },
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines.update_item",
      description:
        "Update a pipeline item (move stage, reassign, change value, etc). MUTATING. For 'move to next stage', look up the pipeline's stages with pipelines.list_pipelines first.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Pipeline item id." },
          stageKey: {
            type: "string",
            description: "New stage key (kanban column / status — same concept).",
          },
          title: { type: "string" },
          valueAmount: { type: "number" },
          assignee: { type: "string" },
          followUpAt: { type: "string", description: "ISO datetime." },
          priority: {
            type: "string",
            enum: ["קריטית", "גבוהה", "בינונית", "נמוכה"],
          },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines.list_pipelines",
      description:
        "List configured pipelines + their stages. Use this when the user wants to move an item to a specific stage, so you can pick the right stageKey.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "meetings.list",
      description:
        "List calendar events / meetings. Use for 'what meetings do I have today/tomorrow/this week'.",
      parameters: {
        type: "object",
        properties: {
          range: {
            type: "string",
            enum: ["today", "tomorrow", "this_week", "upcoming", "all"],
            description: "'upcoming' = next 7 days. Default 'today'.",
          },
          limit: { type: "number", description: "Max results. Default 10." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "meetings.create",
      description: "Create a calendar event / meeting. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          startsAt: {
            type: "string",
            description: "ISO datetime, e.g. 2026-06-15T14:00:00.",
          },
          endsAt: {
            type: "string",
            description:
              "ISO datetime. If omitted, defaults to startsAt + 1 hour.",
          },
          description: { type: "string" },
          location: { type: "string" },
          linkedEntity: {
            type: "string",
            description: "Linked contact name or context.",
          },
          calendarId: {
            type: "string",
            description: "If omitted, uses the first available calendar.",
          },
        },
        required: ["title", "startsAt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contacts.search",
      description:
        "Search contacts by free-text query against name, email, phone, company. Use when the user mentions a person and you need their id to link them to a task / opportunity / meeting.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          limit: { type: "number", description: "Default 10." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contacts.create_note",
      description:
        "Add an activity note to a contact's history. Use this to autonomously document something that happened ('logged call', 'sent quote', etc). MUTATING.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string" },
          body: { type: "string" },
        },
        required: ["contactId", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "documents.list",
      description:
        "List documents / digital signature records. Use for 'pending signatures', 'documents about to expire'.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["all", "draft", "awaiting", "signed", "expired"],
            description:
              "Filter by spec status. 'awaiting' = pending recipient signature.",
          },
          limit: { type: "number", description: "Default 10." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "system.create_self_notification",
      description:
        "Create a notification for the CURRENT user (reminder, follow-up). Use proactively when the user wants to be pinged later about something. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          linkUrl: {
            type: "string",
            description:
              "Optional in-app link the notification should open, e.g. /dashboard/tasks?openTask=<id>",
          },
        },
        required: ["title"],
      },
    },
  },
];

/* ===========================================================================
 * Executors
 * Map<tool-name, async (args) => ToolCallResult>
 * ========================================================================= */

export async function executeToolCall(
  name: string,
  rawArgs: string,
): Promise<ToolCallResult> {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return {
      result: { error: "Invalid JSON arguments." },
      summary: `קריאה ל-${name} נכשלה — JSON לא תקין`,
      mutated: false,
    };
  }
  try {
    switch (name) {
      case "tasks.list":
        return await exec_tasks_list(args);
      case "tasks.create":
        return await exec_tasks_create(args);
      case "tasks.update":
        return await exec_tasks_update(args);
      case "pipelines.list_items":
        return await exec_pipeline_list(args);
      case "pipelines.list_pipelines":
        return await exec_pipeline_list_pipelines();
      case "pipelines.create_item":
        return await exec_pipeline_create(args);
      case "pipelines.update_item":
        return await exec_pipeline_update(args);
      case "meetings.list":
        return await exec_meetings_list(args);
      case "meetings.create":
        return await exec_meetings_create(args);
      case "contacts.search":
        return await exec_contacts_search(args);
      case "contacts.create_note":
        return await exec_contacts_create_note(args);
      case "documents.list":
        return await exec_documents_list(args);
      case "system.create_self_notification":
        return await exec_system_create_notification(args);
      default:
        return {
          result: { error: `Unknown tool: ${name}` },
          summary: `כלי לא מוכר: ${name}`,
          mutated: false,
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      result: { error: msg },
      summary: `שגיאה בהפעלת ${name}: ${msg}`,
      mutated: false,
    };
  }
}

/* ===========================================================================
 * Per-tool implementations
 * Each one keeps payloads small — only fields the model actually
 * needs — so we don't blow context on giant rows.
 * ========================================================================= */

async function exec_tasks_list(args: Record<string, unknown>): Promise<ToolCallResult> {
  const status = (args.status as string) ?? "open";
  const due = (args.due as string) ?? "all";
  const limit = Number(args.limit ?? 20);
  const all = await listTasks();
  const todayIso = isoDate(new Date());
  const filtered = all.filter((t) => {
    if (status === "open" && (t.status === "הושלם" || t.status === "בוטל"))
      return false;
    if (status === "done" && t.status !== "הושלם") return false;
    if (due === "overdue" && (!t.dueDate || t.dueDate.slice(0, 10) >= todayIso))
      return false;
    if (due === "today" && (!t.dueDate || t.dueDate.slice(0, 10) !== todayIso))
      return false;
    if (due === "this_week") {
      if (!t.dueDate) return false;
      const dateMs = new Date(t.dueDate).getTime();
      const weekFromNow = Date.now() + 7 * 24 * 60 * 60 * 1000;
      if (dateMs < Date.now() || dateMs > weekFromNow) return false;
    }
    return true;
  });
  const trimmed = filtered.slice(0, limit).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate,
    assignee: t.assignee,
    linkedEntity: t.linkedEntity,
    linkedContactId: t.linkedContactId,
  }));
  return {
    result: { count: trimmed.length, total: filtered.length, tasks: trimmed },
    summary: `נמצאו ${trimmed.length} משימות`,
    mutated: false,
  };
}

async function exec_tasks_create(args: Record<string, unknown>): Promise<ToolCallResult> {
  const title = String(args.title ?? "").trim();
  if (!title) {
    return {
      result: { error: "title is required" },
      summary: "יצירת משימה: חסרה כותרת",
      mutated: false,
    };
  }
  const res = await createTask({
    title,
    description: (args.description as string) ?? "",
    dueDate: (args.dueDate as string) || null,
    reminderAt: null,
    priority: (args.priority as never) ?? "בינונית",
    status: "פתוח",
    assignee: (args.assignee as string) ?? "",
    linkedEntity: "",
    linkedContactId: (args.linkedContactId as string) || null,
    linkedEntityType: "",
    customFields: {},
  });
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת משימה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { id: res.data.id, title: res.data.title },
    summary: `נוצרה משימה: "${res.data.title}"`,
    mutated: true,
  };
}

async function exec_tasks_update(args: Record<string, unknown>): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id is required" },
      summary: "עדכון משימה: חסר מזהה",
      mutated: false,
    };
  }
  const patch: Record<string, unknown> = {};
  if (args.title !== undefined) patch.title = args.title;
  if (args.description !== undefined) patch.description = args.description;
  if (args.dueDate !== undefined) patch.dueDate = args.dueDate;
  if (args.status !== undefined) patch.status = args.status;
  if (args.priority !== undefined) patch.priority = args.priority;
  if (args.assignee !== undefined) patch.assignee = args.assignee;
  const res = await updateTask(id, patch as never);
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "update failed" },
      summary: `עדכון משימה נכשל: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { id: res.data.id, title: res.data.title, status: res.data.status },
    summary: `עודכנה משימה: "${res.data.title}"`,
    mutated: true,
  };
}

async function exec_pipeline_list(args: Record<string, unknown>): Promise<ToolCallResult> {
  const state = (args.state as string) ?? "active";
  const limit = Number(args.limit ?? 20);
  const assignee = (args.assignee as string)?.trim().toLowerCase();
  const contact = (args.contact as string)?.trim().toLowerCase();
  const [items, pipelines] = await Promise.all([
    listPipelineItems(),
    listPipelines(),
  ]);
  const byId = new Map<string, Pipeline>(pipelines.map((p) => [p.id, p]));
  const filtered = items.filter((it) => {
    const p = byId.get(it.pipelineId);
    if (!p) return state === "all";
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return state === "all";
    const cat = stageLifecycleCategory(stage);
    if (state === "active" && (cat === "success" || cat === "failure")) return false;
    if (state === "won" && cat !== "success") return false;
    if (state === "lost" && cat !== "failure") return false;
    if (assignee && !it.assignee.toLowerCase().includes(assignee)) return false;
    if (contact && !it.contactName.toLowerCase().includes(contact)) return false;
    return true;
  });
  const trimmed = filtered.slice(0, limit).map((it) => {
    const p = byId.get(it.pipelineId);
    const stage = p?.stages.find((s) => s.key === it.stageKey);
    return {
      id: it.id,
      title: it.title,
      pipelineName: p?.name ?? "",
      stageLabel: stage?.label ?? it.stageKey,
      stageKey: it.stageKey,
      lifecycle: stage ? stageLifecycleCategory(stage) : "in_progress",
      valueAmount: it.valueAmount,
      assignee: it.assignee,
      contactName: it.contactName,
      followUpAt: it.followUpAt,
    };
  });
  return {
    result: { count: trimmed.length, total: filtered.length, items: trimmed },
    summary: `נמצאו ${trimmed.length} עסקאות`,
    mutated: false,
  };
}

async function exec_pipeline_list_pipelines(): Promise<ToolCallResult> {
  const pipelines = await listPipelines();
  const trimmed = pipelines.map((p) => ({
    id: p.id,
    name: p.name,
    stages: p.stages.map((s) => ({
      key: s.key,
      label: s.label,
      lifecycle: stageLifecycleCategory(s),
    })),
  }));
  return {
    result: { pipelines: trimmed },
    summary: `${trimmed.length} תהליכים`,
    mutated: false,
  };
}

async function exec_pipeline_create(args: Record<string, unknown>): Promise<ToolCallResult> {
  const title = String(args.title ?? "").trim();
  if (!title) {
    return {
      result: { error: "title is required" },
      summary: "יצירת עסקה: חסרה כותרת",
      mutated: false,
    };
  }
  // Resolve pipeline + stage defaults.
  const pipelines = await listPipelines();
  if (pipelines.length === 0) {
    return {
      result: { error: "no pipelines configured" },
      summary: "אין תהליכים מוגדרים — הגדר אחד תחילה",
      mutated: false,
    };
  }
  const pipeline =
    pipelines.find((p) => p.id === (args.pipelineId as string)) ?? pipelines[0];
  const stageKey =
    (args.stageKey as string) ?? pipeline.stages[0]?.key ?? "";
  const res = await createPipelineItem({
    pipelineId: pipeline.id,
    stageKey,
    title,
    description: "",
    contactName: (args.contactName as string) ?? "",
    contactPhone: (args.contactPhone as string) ?? "",
    contactEmail: (args.contactEmail as string) ?? "",
    contactId: null,
    valueAmount: (args.valueAmount as number) ?? null,
    assignee: (args.assignee as string) ?? "",
    source: (args.source as string) ?? "",
    priority: (args.priority as never) ?? "בינונית",
    followUpAt: null,
    deadline: null,
    customFields: {},
  });
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת עסקה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: {
      id: res.data.id,
      title: res.data.title,
      pipelineName: pipeline.name,
    },
    summary: `נוצרה עסקה: "${res.data.title}" בתהליך ${pipeline.name}`,
    mutated: true,
  };
}

async function exec_pipeline_update(args: Record<string, unknown>): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id is required" },
      summary: "עדכון עסקה: חסר מזהה",
      mutated: false,
    };
  }
  const patch: Record<string, unknown> = {};
  if (args.stageKey !== undefined) patch.stageKey = args.stageKey;
  if (args.title !== undefined) patch.title = args.title;
  if (args.valueAmount !== undefined) patch.valueAmount = args.valueAmount;
  if (args.assignee !== undefined) patch.assignee = args.assignee;
  if (args.followUpAt !== undefined) patch.followUpAt = args.followUpAt;
  if (args.priority !== undefined) patch.priority = args.priority;
  const res = await updatePipelineItem(id, patch as never);
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "update failed" },
      summary: `עדכון עסקה נכשל: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { id: res.data.id, title: res.data.title, stageKey: res.data.stageKey },
    summary: `עודכנה עסקה: "${res.data.title}"`,
    mutated: true,
  };
}

async function exec_meetings_list(args: Record<string, unknown>): Promise<ToolCallResult> {
  const range = (args.range as string) ?? "today";
  const limit = Number(args.limit ?? 10);
  const events = await listCalendarEvents();
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  if (range === "today") end.setDate(end.getDate() + 1);
  else if (range === "tomorrow") {
    start.setDate(start.getDate() + 1);
    end.setDate(end.getDate() + 2);
  } else if (range === "this_week") end.setDate(end.getDate() + 7);
  else if (range === "upcoming") {
    start.setTime(now.getTime());
    end.setDate(now.getDate() + 7);
  } else {
    start.setTime(0);
    end.setFullYear(end.getFullYear() + 10);
  }
  const filtered = events.filter((e) => {
    const t = new Date(e.startsAt).getTime();
    return t >= start.getTime() && t < end.getTime();
  });
  filtered.sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
  const trimmed = filtered.slice(0, limit).map((e) => ({
    id: e.id,
    title: e.title,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    linkedEntity: e.linkedEntity,
    location: e.location,
  }));
  return {
    result: { count: trimmed.length, total: filtered.length, meetings: trimmed },
    summary: `נמצאו ${trimmed.length} פגישות`,
    mutated: false,
  };
}

async function exec_meetings_create(args: Record<string, unknown>): Promise<ToolCallResult> {
  const title = String(args.title ?? "").trim();
  const startsAt = String(args.startsAt ?? "").trim();
  if (!title || !startsAt) {
    return {
      result: { error: "title and startsAt are required" },
      summary: "יצירת פגישה: חסרים שדות חובה",
      mutated: false,
    };
  }
  const calendars = await listCalendars();
  if (calendars.length === 0) {
    return {
      result: { error: "no calendars configured" },
      summary: "אין יומנים מוגדרים",
      mutated: false,
    };
  }
  const calendarId = (args.calendarId as string) ?? calendars[0].id;
  // Default endsAt = startsAt + 1h if not supplied.
  const endsAt =
    (args.endsAt as string) ??
    new Date(new Date(startsAt).getTime() + 60 * 60 * 1000).toISOString();
  const res = await createCalendarEvent({
    calendarId,
    title,
    description: (args.description as string) ?? "",
    startsAt,
    endsAt,
    allDay: false,
    location: (args.location as string) ?? "",
    linkedEntity: (args.linkedEntity as string) ?? "",
    reminderMinutes: 30,
    recurrence: "none",
    availability: "busy",
  });
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת פגישה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { id: res.data.id, title: res.data.title, startsAt: res.data.startsAt },
    summary: `נוצרה פגישה: "${res.data.title}"`,
    mutated: true,
  };
}

async function exec_contacts_search(args: Record<string, unknown>): Promise<ToolCallResult> {
  const query = String(args.query ?? "").trim().toLowerCase();
  if (!query) {
    return {
      result: { contacts: [] },
      summary: "חיפוש איש קשר ריק",
      mutated: false,
    };
  }
  const limit = Number(args.limit ?? 10);
  const all = await listContacts();
  const matches = all.filter((c) => {
    const nameMatch = c.fullName.toLowerCase().includes(query);
    const emailMatch = c.email?.toLowerCase().includes(query);
    const phoneMatch = c.phone?.replace(/\s/g, "").includes(query.replace(/\s/g, ""));
    const companyMatch = c.company?.toLowerCase().includes(query);
    return nameMatch || emailMatch || phoneMatch || companyMatch;
  });
  const trimmed = matches.slice(0, limit).map((c) => ({
    id: c.id,
    fullName: c.fullName,
    email: c.email,
    phone: c.phone,
    company: c.company,
    type: c.type,
  }));
  return {
    result: { count: trimmed.length, total: matches.length, contacts: trimmed },
    summary: `נמצאו ${trimmed.length} אנשי קשר`,
    mutated: false,
  };
}

async function exec_contacts_create_note(args: Record<string, unknown>): Promise<ToolCallResult> {
  const contactId = String(args.contactId ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!contactId || !body) {
    return {
      result: { error: "contactId and body are required" },
      summary: "הוספת הערה: חסרים שדות חובה",
      mutated: false,
    };
  }
  const res = await createContactActivity(contactId, body, "AI", "Label.AI");
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `הוספת הערה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { id: res.data.id },
    summary: `נוספה הערה לאיש הקשר`,
    mutated: true,
  };
}

async function exec_documents_list(args: Record<string, unknown>): Promise<ToolCallResult> {
  const status = (args.status as string) ?? "all";
  const limit = Number(args.limit ?? 10);
  const all = await listDocuments();
  const todayIso = isoDate(new Date());
  const filtered = all.filter((d) => {
    if (status === "all") return true;
    if (status === "draft") return d.status === "טיוטה";
    if (status === "awaiting") return d.status === "ממתין לחתימה";
    if (status === "signed") return d.status === "חתום";
    if (status === "expired") {
      // No explicit "expired" status — derive from `expiresAt`.
      if (!d.expiresAt) return false;
      return d.expiresAt.slice(0, 10) < todayIso;
    }
    return true;
  });
  const trimmed = filtered.slice(0, limit).map((d) => ({
    id: d.id,
    docNumber: d.docNumber,
    title: d.title,
    status: d.status,
    recipientName: d.recipientName,
    expiresAt: d.expiresAt,
    signedAt: d.signedAt,
  }));
  return {
    result: {
      count: trimmed.length,
      total: filtered.length,
      documents: trimmed,
    },
    summary: `נמצאו ${trimmed.length} מסמכים`,
    mutated: false,
  };
}

async function exec_system_create_notification(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const title = String(args.title ?? "").trim();
  if (!title) {
    return {
      result: { error: "title is required" },
      summary: "יצירת תזכורת: חסרה כותרת",
      mutated: false,
    };
  }
  // Look up the current user — the helper creates a notification for
  // them only (RLS-safe).
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) {
    return {
      result: { error: "not signed in" },
      summary: "יצירת תזכורת נכשלה — אינך מחובר",
      mutated: false,
    };
  }
  const res = await createNotification({
    userId,
    type: "system",
    title,
    body: (args.body as string) ?? "",
    linkUrl: (args.linkUrl as string) ?? null,
  });
  if (res.error) {
    return {
      result: { error: res.error },
      summary: `יצירת תזכורת נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { ok: true },
    summary: `נוספה תזכורת: "${title}"`,
    mutated: true,
  };
}

/* ===========================================================================
 * Helpers
 * ========================================================================= */

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
