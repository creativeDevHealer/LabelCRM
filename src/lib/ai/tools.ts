/**
 * Spec 16 — CRM Tool Registry for the AI assistant.
 *
 * Each tool is:
 *   1. A JSON-schema declaration the OpenAI model sees in `tools[]`
 *   2. A server-side executor that the action loop invokes when the
 *      model emits a `tool_call` for it
 *
 * Naming convention: `<domain>_<action>` (e.g. `tasks_create`).
 * (OpenAI requires names matching ^[a-zA-Z0-9_-]+$ — dots are not allowed.)
 *
 * READ tools are safe to run without confirmation — they only
 * surface data. WRITE tools (anything that mutates the DB) carry a
 * `mutates: true` flag; the system prompt instructs the model to
 * ALWAYS describe + confirm before invoking them.
 */

import type { ChatCompletionTool } from "openai/resources/index";

import {
  assertUserConfirmed,
  stripConfirmationArg,
} from "@/lib/ai/confirmation";
import { listTasks, createTask, updateTask, deleteTasks } from "@/lib/db/tasks";
import type { TaskInput } from "@/lib/db/task-types";
import {
  listPipelineItems,
  listPipelines,
  createPipelineItem,
  updatePipelineItem,
  deletePipelineItem,
} from "@/lib/db/pipelines";
import {
  listCalendarEvents,
  listCalendarEventsLinkedTo,
  ensureDefaultCalendar,
} from "@/lib/db/calendars";
import {
  getContact,
  listContacts,
  createContact,
  updateContact,
} from "@/lib/db/contacts";
import { withoutGoogleOriginData } from "@/lib/ai/google-origin";
import {
  dateRangeBounds,
  meetingOccurrencesBetween,
} from "@/lib/ai/meeting-occurrences";
import {
  findWhatsAppChatByPhone,
  getWhatsAppChat,
  listWhatsAppChats,
  listWhatsAppMessages,
} from "@/lib/db/whatsapp";
import { normaliseIlPhone } from "@/lib/whatsapp/phone";
import { hasFeature } from "@/lib/entitlements/server";
import {
  createdWindowBounds,
  isDueWithinWeek,
  meetingRangeBounds,
  toZonedInstantIso,
  zonedDateIso,
} from "@/lib/ai/time-window";
import {
  createContactActivity,
  getContactChildren,
} from "@/lib/db/contact-children";
import {
  listDocuments,
  listDocumentsForContact,
  createDocument,
  updateDocument,
} from "@/lib/db/documents";
import { createNotification } from "@/lib/db/notifications";
import { createClient } from "@/lib/supabase/server";
import { buildMailtoUrl, sendEmail } from "@/lib/email/send";
import {
  stageOutcome,
  type Pipeline,
} from "@/lib/db/pipeline-types";
import { listContactStatuses } from "@/lib/db/contact-statuses";
import { matchConfiguredStatus } from "@/lib/contact-status-resolve";

const USER_CONFIRMED_PROP = {
  userConfirmed: {
    type: "boolean" as const,
    description:
      "חובה: true רק לאחר שהמשתמש אישר במפורש (כן, המשך, בסדר). בלי אישור — הפעולה תיחסם.",
  },
};

function siteOrigin(): string {
  return process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";
}

/** The model's `limit`, bounded — it sometimes sends 0, a string, or 10000. */
function clampLimit(raw: unknown, fallback: number, max = 100): number {
  const n = Math.floor(Number(raw ?? fallback));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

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
      name: "tasks_list",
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
              "Filter by due date: 'overdue' (past due), 'today', 'this_week' (today through the next 7 days — use for 'my upcoming tasks'), or 'all'. Default 'all'. Filtered results are sorted by due date.",
            enum: ["overdue", "today", "this_week", "all"],
          },
          contactId: {
            type: "string",
            description:
              "Only tasks linked to this contact (id from contacts_search). Use for 'what tasks are open for Dana'.",
          },
          contact: {
            type: "string",
            description:
              "Only tasks whose linked contact/entity name contains this text — when you have a name but no id.",
          },
          assignee: {
            type: "string",
            description:
              "Only tasks assigned to someone whose name contains this text. For 'my tasks', pass the user's first name.",
          },
          limit: { type: "number", description: "Max results. Default 20, max 100." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tasks_create",
      description:
        "Create a new task. MUTATING. Always confirm with the user first by describing the title + due date + assignee.",
      parameters: {
        type: "object",
        required: ["title"],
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
          ...USER_CONFIRMED_PROP,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tasks_update",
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
          linkedContactId: {
            type: "string",
            description:
              "Link the task to a contact. Pass a contact id from contacts_search; pass an empty string to unlink. The contact's display name is resolved server-side.",
          },
          ...USER_CONFIRMED_PROP,
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tasks_delete",
      description:
        "Delete one or more tasks by id. MUTATING. Always confirm with the user first.",
      parameters: {
        type: "object",
        properties: {
          ids: {
            type: "array",
            items: { type: "string" },
            description: "Task ids to delete.",
          },
          ...USER_CONFIRMED_PROP,
        },
        required: ["ids"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines_list_items",
      description:
        "List pipeline (process) items / opportunities. Use for 'show me opportunities', 'what's in my pipeline', 'open deals'. Returns id, title, status (stage label), pipeline, value, assignee, contact.",
      parameters: {
        type: "object",
        properties: {
          state: {
            type: "string",
            description:
              "'active' (status not marked as an outcome), 'won' (status marked הצלחה), 'lost' (marked ללא הצלחה or לא רלוונטי), or 'all'.",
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
      name: "pipelines_create_item",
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
          ...USER_CONFIRMED_PROP,
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines_update_item",
      description:
        "Update a pipeline item (move stage, reassign, change value, etc). MUTATING. For 'move to next stage', look up the pipeline's stages with pipelines_list_pipelines first.",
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
          ...USER_CONFIRMED_PROP,
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines_delete_item",
      description:
        "Delete a pipeline item / opportunity by id. MUTATING. Always confirm first.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Pipeline item id." },
          ...USER_CONFIRMED_PROP,
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pipelines_list_pipelines",
      description:
        "List configured pipelines + their stages. Use this when the user wants to move an item to a specific stage, so you can pick the right stageKey.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "meetings_list",
      description:
        "List calendar events / meetings created in Label. Use for 'what meetings do I have today/tomorrow/this week', 'what did I have last Tuesday', 'when is my next meeting with Dana'. Repeating meetings are returned once per occurrence. Meetings synced from Google Calendar are never included (privacy) — see the result's `note`.",
      parameters: {
        type: "object",
        properties: {
          range: {
            type: "string",
            enum: ["today", "tomorrow", "this_week", "upcoming", "all"],
            description:
              "'upcoming' = next 7 days. Default 'today'. Ignored when from/to are given.",
          },
          from: {
            type: "string",
            description:
              "First day, YYYY-MM-DD (Israel date). Use with `to` for any other window, past or future.",
          },
          to: {
            type: "string",
            description: "Last day, YYYY-MM-DD, inclusive. Defaults to `from`.",
          },
          contact: {
            type: "string",
            description:
              "Only meetings linked to this person — matched against the meeting's linked contact name and title.",
          },
          limit: { type: "number", description: "Max results. Default 10, max 100." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "meetings_create",
      description: "Create a calendar event / meeting. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          startsAt: {
            type: "string",
            description:
              "Israel local wall-clock time, ISO without offset, e.g. 2026-06-15T14:00:00.",
          },
          endsAt: {
            type: "string",
            description:
              "Israel local wall-clock time, ISO without offset. If omitted, defaults to startsAt + 1 hour.",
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
          ...USER_CONFIRMED_PROP,
        },
        required: ["title", "startsAt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "meetings_delete",
      description:
        "Delete a calendar event / meeting by id. MUTATING. Always confirm first.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Calendar event id." },
          ...USER_CONFIRMED_PROP,
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contacts_search",
      description:
        "Search contacts by free-text query against name, email, phone, company. Use ONLY when the user names a specific person and you need their id. For 'how many contacts / leads do I have' or 'which leads came in today', use contacts_list instead — this tool needs a search term and cannot count.",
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
      // Contacts previously had only `contacts_search`, which requires a query
      // term. Asked "how many leads came in today?", the model had nothing to
      // call but search — it searched for "" , got an empty list back, and
      // reported that the workspace had no contacts at all. Tasks already had
      // `tasks_list` for exactly this; contacts now match.
      name: "contacts_list",
      description:
        "List and COUNT contacts, optionally filtered by type, status or when they were created. Use for 'how many contacts do I have', 'how many leads came in today', 'show me my clients', 'new leads this week'. Returns `total` (the full count matching the filter) plus a capped sample of rows.",
      parameters: {
        type: "object",
        properties: {
          type: {
            type: "string",
            description:
              "Contact type filter. 'ליד' = lead, 'לקוח' = client, 'ספק' = supplier, 'קולגה' = collaborator, 'צוות' = team member. Omit or 'all' for every type.",
            enum: ["ליד", "לקוח", "ספק", "קולגה", "צוות", "all"],
          },
          status: {
            type: "string",
            description:
              "Filter by the contact's status column (team-configurable, e.g. 'חדש'). Omit for all statuses.",
          },
          created: {
            type: "string",
            description:
              "Filter by creation date: 'today', 'yesterday', 'this_week', 'this_month', or 'all'. Default 'all'.",
            enum: ["today", "yesterday", "this_week", "this_month", "all"],
          },
          limit: {
            type: "number",
            description:
              "Max rows returned. Default 20. `total` always reflects the full match count regardless of this.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      // Client QA (2026-09-30) — "if the information exists inside Label, the
      // assistant should be able to use it." Notes could be written
      // (contacts_create_note) but never read back.
      name: "contacts_get",
      description:
        "Everything Label holds on ONE contact: details, status, source, activity notes, linked tasks, projects, meetings, signature documents, and whether there is a WhatsApp conversation. Use for 'tell me about Dana', 'what's the latest with Dana', 'what did we write about him', 'what's her status'. Get the id from contacts_search first.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string" },
        },
        required: ["contactId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whatsapp_list_chats",
      description:
        "List the team's WhatsApp conversations (connected number), most recent first, with the last message, unread count and the matching CRM contact. Use for 'who wrote to me on WhatsApp', 'unread WhatsApp messages', 'recent WhatsApp chats'. Reading never marks a chat as read.",
      parameters: {
        type: "object",
        properties: {
          unreadOnly: { type: "boolean", description: "Only chats with unread messages." },
          query: {
            type: "string",
            description: "Only chats whose name, contact name or phone contains this text.",
          },
          limit: { type: "number", description: "Default 20, max 100." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whatsapp_get_conversation",
      description:
        "Read the messages of ONE WhatsApp conversation, oldest first. Identify it by contactId (from contacts_search), by phone number, or by chatId (from whatsapp_list_chats). Use for 'what did Dana write on WhatsApp', 'summarise my WhatsApp with 050-1234567'. Reading never marks the chat as read.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string" },
          phone: { type: "string", description: "Any format — 050-…, +972…" },
          chatId: { type: "string" },
          limit: {
            type: "number",
            description: "How many of the most recent messages. Default 30, max 100.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contacts_create",
      description:
        "Create a new contact. MUTATING. Always confirm name + key fields with the user first.",
      parameters: {
        type: "object",
        properties: {
          fullName: { type: "string" },
          email: { type: "string" },
          phone: { type: "string" },
          company: { type: "string" },
          type: {
            type: "string",
            enum: ["ליד", "לקוח", "ספק", "קולגה", "צוות"],
            description: "Contact type. Default 'ליד'.",
          },
          ...USER_CONFIRMED_PROP,
        },
        required: ["fullName"],
      },
    },
  },
  {
    type: "function",
    function: {
      // Dev Corrections §43 — "Updating contact details" and "Changing
      // statuses" are both on the QA list, and neither was reachable: the
      // assistant could create a contact and note against it, but never
      // correct one. Asked to fix a phone number it had no move except to
      // create a duplicate.
      name: "contacts_update",
      description:
        "Update an existing contact's details or status. MUTATING. Resolve the contact with contacts_search or contacts_list first — never guess an id. Only the fields you pass are changed; omit everything you are not deliberately setting.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string" },
          fullName: { type: "string" },
          email: { type: "string" },
          phone: { type: "string" },
          company: { type: "string" },
          type: {
            type: "string",
            enum: ["ליד", "לקוח", "ספק", "קולגה", "צוות"],
          },
          status: {
            type: "string",
            // Spec 8 §10 — statuses are per-team, so no fixed enum: the
            // executor validates against the team's list and replies with
            // the valid names when it doesn't match.
            description:
              "Contact status — must be one of the team's configured statuses (see the `status` values contacts_list returns).",
          },
          ...USER_CONFIRMED_PROP,
        },
        required: ["contactId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "contacts_create_note",
      description:
        "Add an activity note to a contact's history. Use this to autonomously document something that happened ('logged call', 'sent quote', etc). MUTATING.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string" },
          body: { type: "string" },
          ...USER_CONFIRMED_PROP,
        },
        required: ["contactId", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "documents_list",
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
      name: "documents_create",
      description:
        "Create a document record (draft). Does NOT upload a PDF — user must attach PDF in Documents module before sending for signature. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          recipientName: { type: "string" },
          recipientEmail: { type: "string" },
          recipientPhone: { type: "string" },
          notes: { type: "string" },
          ...USER_CONFIRMED_PROP,
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "documents_get_sign_link",
      description:
        "Get the public signing URL for a document (read-only). Requires the document to have a sign token.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Document id." },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "documents_send_for_signature",
      description:
        "Mark a document as awaiting signature and email the signing link to the recipient (or return mailto fallback). Document must already have a PDF attached. MUTATING.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Document id." },
          emailNotes: {
            type: "string",
            description: "Optional intro text in the email body.",
          },
          ...USER_CONFIRMED_PROP,
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "revenue_summary",
      description:
        "Summarize won deal revenue for the last quarter (or custom months back). Use for 'revenue summary', 'how much did we close'. Returns monthly breakdown + chart data.",
      parameters: {
        type: "object",
        properties: {
          monthsBack: {
            type: "number",
            description: "How many months to include. Default 3 (last quarter).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "system_create_self_notification",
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
          ...USER_CONFIRMED_PROP,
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
  const confirm = assertUserConfirmed(name, args);
  if (!confirm.ok) {
    return {
      result: confirm.result,
      summary: confirm.summary,
      mutated: false,
    };
  }
  const cleanArgs = stripConfirmationArg(args);
  try {
    switch (name) {
      case "tasks_list":
        return await exec_tasks_list(cleanArgs);
      case "tasks_create":
        return await exec_tasks_create(cleanArgs);
      case "tasks_update":
        return await exec_tasks_update(cleanArgs);
      case "tasks_delete":
        return await exec_tasks_delete(cleanArgs);
      case "pipelines_list_items":
        return await exec_pipeline_list(cleanArgs);
      case "pipelines_list_pipelines":
        return await exec_pipeline_list_pipelines();
      case "pipelines_create_item":
        return await exec_pipeline_create(cleanArgs);
      case "pipelines_update_item":
        return await exec_pipeline_update(cleanArgs);
      case "pipelines_delete_item":
        return await exec_pipeline_delete_item(cleanArgs);
      case "meetings_list":
        return await exec_meetings_list(cleanArgs);
      case "meetings_create":
        return await exec_meetings_create(cleanArgs);
      case "meetings_delete":
        return await exec_meetings_delete(cleanArgs);
      case "contacts_search":
        return await exec_contacts_search(cleanArgs);
      case "contacts_list":
        return await exec_contacts_list(cleanArgs);
      case "contacts_get":
        return await exec_contacts_get(cleanArgs);
      case "whatsapp_list_chats":
        return await exec_whatsapp_list_chats(cleanArgs);
      case "whatsapp_get_conversation":
        return await exec_whatsapp_get_conversation(cleanArgs);
      case "contacts_create":
        return await exec_contacts_create(cleanArgs);
      case "contacts_update":
        return await exec_contacts_update(cleanArgs);
      case "contacts_create_note":
        return await exec_contacts_create_note(cleanArgs);
      case "documents_list":
        return await exec_documents_list(cleanArgs);
      case "documents_create":
        return await exec_documents_create(cleanArgs);
      case "documents_get_sign_link":
        return await exec_documents_get_sign_link(cleanArgs);
      case "documents_send_for_signature":
        return await exec_documents_send_for_signature(cleanArgs);
      case "revenue_summary":
        return await exec_revenue_summary(cleanArgs);
      case "system_create_self_notification":
        return await exec_system_create_notification(cleanArgs);
      default:
        return {
          result: { error: `Unknown tool: ${name}` },
          summary: `כלי לא מוכר: ${name}`,
          mutated: false,
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // The real text goes to the server log; the model gets something it can
    // safely repeat. Raw PostgREST strings ("Cannot coerce the result to a
    // single JSON object") were reaching users verbatim and reading as a
    // broken system rather than a refused action.
    console.error(`[ai] tool ${name} threw`, msg);
    return {
      result: { error: "הפעולה נכשלה" },
      summary: `שגיאה בהפעלת ${name}`,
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
  const limit = clampLimit(args.limit, 20);
  const contactId = typeof args.contactId === "string" ? args.contactId.trim() : "";
  const contact = typeof args.contact === "string" ? args.contact.trim().toLowerCase() : "";
  const assignee = typeof args.assignee === "string" ? args.assignee.trim().toLowerCase() : "";
  const all = await listTasks();
  // Spec 8 §4.3 — the Israel date, not the server's (UTC on Vercel).
  const todayIso = zonedDateIso();
  const filtered = all.filter((t) => {
    // Client QA (2026-09-30) — "which tasks are open for Dana?" had no filter
    // to use, so the answer was whatever survived the newest-20 cut.
    if (contactId && t.linkedContactId !== contactId) return false;
    if (contact && !(t.linkedEntity ?? "").toLowerCase().includes(contact)) return false;
    if (assignee && !(t.assignee ?? "").toLowerCase().includes(assignee)) return false;
    if (status === "open" && (t.status === "הושלם" || t.status === "בוטל"))
      return false;
    if (status === "done" && t.status !== "הושלם") return false;
    if (due === "overdue" && (!t.dueDate || t.dueDate.slice(0, 10) >= todayIso))
      return false;
    if (due === "today" && (!t.dueDate || t.dueDate.slice(0, 10) !== todayIso))
      return false;
    if (due === "this_week" && !isDueWithinWeek(t.dueDate, todayIso))
      return false;
    return true;
  });
  // listTasks is newest-created first; for a date-filtered question
  // ("my upcoming tasks") the useful order — and the one `limit` should cut
  // by — is soonest due first.
  if (due !== "all") {
    filtered.sort((a, b) =>
      (a.dueDate ?? "").localeCompare(b.dueDate ?? ""),
    );
  }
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

/**
 * Resolve a contact id into the three fields a link actually needs.
 *
 * A link is only half-written if you store `linked_contact_id` alone: every
 * surface in the app renders `linked_entity`, the display text. Writing the id
 * with an empty label produces a task that is linked in the database and shows
 * "no linked entity" in the UI — which is indistinguishable from not linking.
 *
 * Shared by create and update so the two cannot drift apart again.
 */
type ContactLinkFields = Pick<
  TaskInput,
  "linkedContactId" | "linkedEntityType" | "linkedEntity"
>;

async function resolveContactLink(
  contactId: string,
): Promise<{ ok: true; fields: ContactLinkFields } | { ok: false }> {
  const id = contactId.trim();
  if (!id) {
    return {
      ok: true,
      fields: {
        linkedContactId: null,
        linkedEntityType: "",
        linkedEntity: "",
      },
    };
  }
  const contact = (await listContacts()).find((c) => c.id === id);
  if (!contact) return { ok: false };
  return {
    ok: true,
    fields: {
      linkedContactId: contact.id,
      linkedEntityType: "contact",
      linkedEntity: contact.company
        ? `${contact.fullName} • ${contact.company}`
        : contact.fullName,
    },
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
  const link = await resolveContactLink(String(args.linkedContactId ?? ""));
  if (!link.ok) {
    return {
      result: { error: "contact_not_found" },
      summary: "יצירת משימה נכשלה: איש הקשר לא נמצא",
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
    customFields: {},
    // Spreads linkedContactId + linkedEntityType + linkedEntity together.
    // These three must always be written as a set.
    ...link.fields,
  });
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת משימה נכשלה: ${res.error ?? "שגיאה לא ידועה"}`,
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

  // Linking to a contact was simply not expressible before: the tool accepted
  // no such field, so "link this task to Sharon Levy" could only turn into an
  // update the database rejected.
  if (args.linkedContactId !== undefined) {
    const link = await resolveContactLink(String(args.linkedContactId ?? ""));
    if (!link.ok) {
      return {
        result: { error: "contact_not_found" },
        summary: "עדכון משימה נכשל: איש הקשר לא נמצא",
        mutated: false,
      };
    }
    Object.assign(patch, link.fields);
  }

  const res = await updateTask(id, patch as never);
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "update failed" },
      summary: `עדכון משימה נכשל: ${res.error ?? "שגיאה לא ידועה"}`,
      mutated: false,
    };
  }
  return {
    // No id: it is a database key, meaningless to the user, and the model
    // repeats whatever it is given.
    result: { title: res.data.title, status: res.data.status },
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
    // Spec 8 §10 — by the status's outcome mark. "lost" keeps covering
    // לא רלוונטי too, as it did when that folded into the failure category.
    const outcome = stageOutcome(stage);
    if (state === "active" && outcome !== null) return false;
    if (state === "won" && outcome !== "success") return false;
    if (state === "lost" && outcome !== "failure" && outcome !== "irrelevant") return false;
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
      outcome: (stage && stageOutcome(stage)) ?? "open",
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
      outcome: stageOutcome(s) ?? "open",
    })),
  }));
  return {
    result: { pipelines: trimmed },
    summary: `${trimmed.length} פרויקטים`,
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
      summary: "אין פרויקטים מוגדרים — הגדר אחד תחילה",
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
    summary: `נוצרה עסקה: "${res.data.title}" בפרויקט ${pipeline.name}`,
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
  const limit = clampLimit(args.limit, 10);
  const from = typeof args.from === "string" ? args.from.trim() : "";
  const to = typeof args.to === "string" ? args.to.trim() : "";
  const contact = typeof args.contact === "string" ? args.contact.trim().toLowerCase() : "";

  // Limited Use / privacy policy: events that came FROM Google must never
  // reach a model provider. Meetings created in Label stay visible even once
  // synced to Google (QA 29-09 §15) — see lib/ai/google-origin.
  let events = await withoutGoogleOriginData(await listCalendarEvents());
  if (contact) {
    events = events.filter(
      (e) =>
        e.linkedEntity.toLowerCase().includes(contact) ||
        e.title.toLowerCase().includes(contact),
    );
  }

  // Spec 8 §4.3 — Israel days. `setHours(0)` on a UTC server started "today"
  // at 02:00/03:00 local and filed early-morning meetings under yesterday.
  let bounds: { start: number; end: number };
  if (from || to) {
    const explicit = dateRangeBounds(from || to, to || from);
    if (!explicit) {
      return {
        result: { error: "from / to must be YYYY-MM-DD dates" },
        summary: "טווח תאריכים לא תקין",
        mutated: false,
      };
    }
    bounds = explicit;
  } else {
    bounds = meetingRangeBounds(range);
  }

  let rows: { event: (typeof events)[number]; startsAt: string; endsAt: string }[];
  if (Number.isFinite(bounds.start) && Number.isFinite(bounds.end)) {
    // Recurring meetings expanded into their occurrences, and meetings already
    // under way counted — the same answer the calendar shows.
    rows = meetingOccurrencesBetween(events, bounds.start, bounds.end);
  } else {
    // `all` has no window to expand into. Nearest to now first: sorting
    // ascending used to hand back the ten OLDEST meetings ever booked.
    const now = Date.now();
    rows = events
      .map((e) => ({ event: e, startsAt: e.startsAt, endsAt: e.endsAt }))
      .sort(
        (a, b) =>
          Math.abs(Date.parse(a.startsAt) - now) - Math.abs(Date.parse(b.startsAt) - now),
      );
  }

  const trimmed = rows.slice(0, limit).map(({ event: e, startsAt, endsAt }) => ({
    id: e.id,
    title: e.title,
    startsAt,
    endsAt,
    allDay: e.allDay,
    recurring: e.recurrence !== "none",
    linkedEntity: e.linkedEntity,
    location: e.location,
    description: e.description ? e.description.slice(0, 300) : "",
  }));
  return {
    result: {
      count: trimmed.length,
      total: rows.length,
      meetings: trimmed,
      note: GOOGLE_MEETINGS_NOTE,
    },
    summary: `נמצאו ${trimmed.length} פגישות`,
    mutated: false,
  };
}

/**
 * Client report (2026-09-30) — with Google Calendar connected, "what meetings
 * do I have?" got "none": `withoutGoogleData` had dropped every synced meeting
 * and the model read the empty list as an empty diary.
 *
 * Deliberately STATIC. Saying "N meetings were hidden", or even "some were",
 * is a value derived from Google data, which the privacy policy promises never
 * reaches the model. Nor can it key off the caller's Google connection: events
 * are team-scoped, so a teammate's synced meetings are withheld too.
 */
const GOOGLE_MEETINGS_NOTE =
  "This list contains only meetings created in Label. Meetings synced from Google Calendar are never shared with the assistant, for privacy. If the list is empty or a meeting the user mentions is missing, do NOT say they have no meetings — say you can only see meetings created in Label and that Google Calendar meetings are on the Calendar page (יומן).";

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
  // The user may never have opened the calendar page, so no calendar row
  // exists yet — bootstrap the same default the calendar view creates
  // instead of failing. Google Calendar connection is NOT required.
  const defaultCalendar = await ensureDefaultCalendar();
  if (!defaultCalendar) {
    return {
      result: {
        error:
          "could not create a default calendar; ask the user to open the Calendar page once, or check their session",
      },
      summary: "יצירת יומן ברירת מחדל נכשלה",
      mutated: false,
    };
  }
  const calendarId = (args.calendarId as string) ?? defaultCalendar.id;
  // Spec 8 §4.3 — the model speaks Israel wall-clock time. Pin it before it
  // reaches `timestamptz`, which would otherwise read it as UTC and move a
  // 14:00 meeting to 17:00.
  const startsAtIso = toZonedInstantIso(startsAt);
  // Default endsAt = startsAt + 1h if not supplied.
  const endsAt = args.endsAt
    ? toZonedInstantIso(String(args.endsAt))
    : new Date(new Date(startsAtIso).getTime() + 60 * 60 * 1000).toISOString();
  // BUG-014 — through the synced write, so a meeting the assistant creates
  // in a connected Google calendar reaches Google (a local one stays local).
  const { createEventSynced } = await import("@/lib/google-calendar/label-writes");
  const res = await createEventSynced({
    calendarId,
    title,
    description: (args.description as string) ?? "",
    startsAt: startsAtIso,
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

async function exec_contacts_list(args: Record<string, unknown>): Promise<ToolCallResult> {
  const type = String(args.type ?? "all");
  const status = String(args.status ?? "").trim();
  const created = String(args.created ?? "all");
  const limit = Math.max(1, Math.min(100, Number(args.limit ?? 20)));

  const all = await listContacts();
  // Israel days, not the server's: a UTC boundary drops every contact created
  // between midnight and 02:00/03:00 local — precisely the overnight Facebook
  // lead imports. See lib/ai/time-window (Spec 8 §4.3).
  const window = createdWindowBounds(created);

  const matches = all.filter((c) => {
    if (type !== "all" && c.type !== type) return false;
    if (status && c.status !== status) return false;
    if (window) {
      const at = Date.parse(c.createdAt);
      if (Number.isNaN(at) || at < window.since || at >= window.until)
        return false;
    }
    return true;
  });

  const rows = matches.slice(0, limit).map((c) => ({
    id: c.id,
    fullName: c.fullName,
    email: c.email,
    phone: c.phone,
    company: c.company,
    type: c.type,
    status: c.status,
    createdAt: c.createdAt,
    // Where the contact came from — lets the assistant answer "how many leads
    // came from Facebook?" without another tool.
    source: c.utm?.platform || "",
    campaign: c.utm?.source || "",
  }));

  return {
    // `total` is the honest count; `rows` is a capped sample. Reporting only
    // `rows.length` is how a "how many" question gets answered with the page
    // size instead of the real number.
    result: { total: matches.length, returned: rows.length, contacts: rows },
    summary: `נמצאו ${matches.length} אנשי קשר`,
    mutated: false,
  };
}

async function exec_contacts_search(args: Record<string, unknown>): Promise<ToolCallResult> {
  const query = String(args.query ?? "").trim().toLowerCase();
  if (!query) {
    // A model asked "how many contacts do I have?" has no search term, and
    // used to land here — returning [] , which reads as "you have none".
    // Falling through to the list makes the honest answer the default.
    return exec_contacts_list({ limit: args.limit ?? 20 });
  }
  const limit = clampLimit(args.limit, 10);
  const all = await listContacts();
  // A number in any written form — "050-123-4567", "+972 50…", "0501234567" —
  // compared in the canonical form the WhatsApp inbox matches on. Stripping
  // only whitespace missed every stored number that had a dash in it.
  const queryDigits = query.replace(/[^0-9]/g, "");
  const queryPhone = queryDigits.length >= 7 ? normaliseIlPhone(queryDigits) : null;
  const matches = all.filter((c) => {
    const nameMatch = c.fullName.toLowerCase().includes(query);
    const emailMatch = c.email?.toLowerCase().includes(query);
    const phoneMatch = queryPhone
      ? !!normaliseIlPhone(c.phone)?.includes(queryPhone)
      : // A fragment ("the one ending 4567") — plain digit containment.
        queryDigits.length >= 3 &&
        (c.phone ?? "").replace(/[^0-9]/g, "").includes(queryDigits);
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
    status: c.status,
  }));
  return {
    result: { count: trimmed.length, total: matches.length, contacts: trimmed },
    summary: `נמצאו ${trimmed.length} אנשי קשר`,
    mutated: false,
  };
}

const clip = (s: string | null | undefined, n: number) =>
  !s ? "" : s.length > n ? `${s.slice(0, n)}…` : s;

async function exec_contacts_get(args: Record<string, unknown>): Promise<ToolCallResult> {
  const contactId = String(args.contactId ?? "").trim();
  if (!contactId) {
    return {
      result: { error: "contactId is required — find it with contacts_search" },
      summary: "פרטי איש קשר: חסר מזהה",
      mutated: false,
    };
  }
  const contact = await getContact(contactId);
  if (!contact) {
    return {
      result: { error: "Contact not found" },
      summary: "איש הקשר לא נמצא",
      mutated: false,
    };
  }

  const phone = normaliseIlPhone(contact.phone);
  const [children, tasks, linkedEvents, documents, items, pipelines, whatsappIncluded] =
    await Promise.all([
      getContactChildren(contactId),
      listTasks(),
      listCalendarEventsLinkedTo(contact.fullName),
      listDocumentsForContact(contactId),
      listPipelineItems(),
      listPipelines(),
      hasFeature("whatsapp"),
    ]);
  const chat = phone && whatsappIncluded ? await findWhatsAppChatByPhone(phone) : null;

  // Same boundary as meetings_list: Google-origin meetings never reach the model.
  const events = await withoutGoogleOriginData(linkedEvents);
  const now = Date.now();
  const quarter = 90 * 86_400_000;
  const upcoming = meetingOccurrencesBetween(events, now, now + quarter).slice(0, 5);
  const recent = meetingOccurrencesBetween(events, now - quarter, now).slice(-5).reverse();
  const meeting = (o: (typeof upcoming)[number]) => ({
    id: o.event.id,
    title: o.event.title,
    startsAt: o.startsAt,
    endsAt: o.endsAt,
  });

  const byPipeline = new Map<string, Pipeline>(pipelines.map((p) => [p.id, p]));

  return {
    result: {
      contact: {
        id: contact.id,
        fullName: contact.fullName,
        type: contact.type,
        status: contact.status,
        company: contact.company,
        phone: contact.phone,
        email: contact.email,
        birthday: contact.birthday,
        // Address only. The same record carries bank details, which have no
        // business in a model payload.
        city: contact.extendedInfo?.city ?? "",
        street: contact.extendedInfo?.street ?? "",
        createdAt: contact.createdAt,
        source: contact.utm?.platform ?? "",
        campaign: contact.utm?.source ?? "",
        leadForm: contact.utm?.formName ?? "",
      },
      // Newest first — the drawer's activity log, including notes the
      // assistant itself added.
      notes: children.activities.slice(0, 20).map((a) => ({
        author: a.author,
        body: clip(a.body, 500),
        occurredAt: a.occurredAt,
      })),
      notesTotal: children.activities.length,
      tasks: tasks
        .filter((t) => t.linkedContactId === contactId)
        .slice(0, 20)
        .map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          dueDate: t.dueDate,
          assignee: t.assignee,
        })),
      projects: items
        .filter((it) => it.contactId === contactId)
        .slice(0, 20)
        .map((it) => {
          const p = byPipeline.get(it.pipelineId);
          const stage = p?.stages.find((s) => s.key === it.stageKey);
          return {
            id: it.id,
            title: it.title,
            pipelineName: p?.name ?? "",
            stageLabel: stage?.label ?? it.stageKey,
            outcome: (stage && stageOutcome(stage)) ?? "open",
            valueAmount: it.valueAmount,
            assignee: it.assignee,
          };
        }),
      upcomingMeetings: upcoming.map(meeting),
      recentMeetings: recent.map(meeting),
      meetingsNote: GOOGLE_MEETINGS_NOTE,
      documents: documents.slice(0, 20).map((d) => ({
        id: d.id,
        title: d.title,
        status: d.status,
        signedAt: d.signedAt,
        expiresAt: d.expiresAt,
      })),
      uploadedFiles: children.documents.slice(0, 20).map((f) => f.fileName),
      whatsapp: chat
        ? {
            chatId: chat.id,
            lastMessageAt: chat.lastMessageAt,
            lastMessage: clip(chat.lastMessageText, 200),
            unreadCount: chat.unreadCount,
          }
        : null,
    },
    summary: `נטען כרטיס איש הקשר ${contact.fullName}`,
    mutated: false,
  };
}

/** WhatsApp is a plan feature (לא כלול in בסיסי); its page is gated on it, so
 *  the assistant is too — otherwise it would read an inbox the plan hides. */
async function whatsappGateError(): Promise<ToolCallResult | null> {
  if (await hasFeature("whatsapp")) return null;
  return {
    result: {
      error:
        "WhatsApp is not included in the team's current plan. Tell the user it is available from the Growth plan (צמיחה).",
    },
    summary: "וואטסאפ אינו כלול בחבילה",
    mutated: false,
  };
}

async function exec_whatsapp_list_chats(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const gate = await whatsappGateError();
  if (gate) return gate;
  const limit = clampLimit(args.limit, 20);
  const unreadOnly = args.unreadOnly === true;
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const queryPhone = query.replace(/[^0-9]/g, "").length >= 7 ? normaliseIlPhone(query) : null;

  // The inbox's own list — the 100 most recently active chats.
  const chats = await listWhatsAppChats(100);
  const filtered = chats.filter((c) => {
    if (unreadOnly && c.unreadCount === 0) return false;
    if (!query) return true;
    return (
      (c.displayName ?? "").toLowerCase().includes(query) ||
      (c.contact?.fullName ?? "").toLowerCase().includes(query) ||
      (!!queryPhone && !!c.phone?.includes(queryPhone))
    );
  });
  const trimmed = filtered.slice(0, limit).map((c) => ({
    chatId: c.id,
    name: c.contact?.fullName || c.displayName || c.phone || "",
    phone: c.phone,
    isGroup: c.isGroup,
    lastMessageAt: c.lastMessageAt,
    lastMessage: clip(c.lastMessageText, 200),
    unreadCount: c.unreadCount,
    contact: c.contact
      ? { id: c.contact.id, fullName: c.contact.fullName, status: c.contact.status }
      : null,
  }));
  return {
    result: {
      count: trimmed.length,
      total: filtered.length,
      chats: trimmed,
      ...(chats.length === 0
        ? {
            note: "No WhatsApp conversations are stored. WhatsApp may not be connected — it connects from the WhatsApp page (וואטסאפ) by scanning a QR code.",
          }
        : {}),
    },
    summary: `נמצאו ${trimmed.length} שיחות וואטסאפ`,
    mutated: false,
  };
}

async function exec_whatsapp_get_conversation(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const gate = await whatsappGateError();
  if (gate) return gate;
  const limit = clampLimit(args.limit, 30);
  const chatId = typeof args.chatId === "string" ? args.chatId.trim() : "";
  const contactId = typeof args.contactId === "string" ? args.contactId.trim() : "";
  const rawPhone = typeof args.phone === "string" ? args.phone : "";

  let chat = chatId ? await getWhatsAppChat(chatId) : null;
  if (!chat && contactId) {
    const contact = await getContact(contactId);
    const phone = normaliseIlPhone(contact?.phone);
    if (!contact) {
      return {
        result: { error: "Contact not found" },
        summary: "איש הקשר לא נמצא",
        mutated: false,
      };
    }
    if (!phone) {
      return {
        result: { error: `${contact.fullName} has no phone number in Label, so no WhatsApp conversation can be matched.` },
        summary: "לאיש הקשר אין מספר טלפון",
        mutated: false,
      };
    }
    chat = await findWhatsAppChatByPhone(phone);
  }
  if (!chat && rawPhone) {
    const phone = normaliseIlPhone(rawPhone);
    if (phone) chat = await findWhatsAppChatByPhone(phone);
  }
  if (!chat) {
    return {
      result: {
        error: chatId || contactId || rawPhone
          ? "No WhatsApp conversation with this person is stored in Label."
          : "Pass contactId, phone or chatId.",
      },
      summary: "לא נמצאה שיחת וואטסאפ",
      mutated: false,
    };
  }

  // Straight from the DAL, NOT the inbox's loadThreadAction — that one marks
  // the chat read, and asking the assistant must not clear the unread badge.
  const messages = await listWhatsAppMessages(chat.id, limit);
  return {
    result: {
      chat: {
        chatId: chat.id,
        name: chat.contact?.fullName || chat.displayName || chat.phone || "",
        phone: chat.phone,
        isGroup: chat.isGroup,
        contactId: chat.contact?.id ?? null,
        unreadCount: chat.unreadCount,
      },
      // `in` = the contact wrote to us; `out` = sent from the team's number.
      messages: messages.map((m) => ({
        direction: m.direction,
        sender: m.senderName ?? undefined,
        text: clip(m.body, 1000),
        type: m.messageType,
        attachment: m.hasMedia ? m.mediaFilename || m.messageType : undefined,
        sentAt: m.sentAt,
      })),
    },
    summary: `נטענו ${messages.length} הודעות וואטסאפ`,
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

async function exec_tasks_delete(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const ids = Array.isArray(args.ids)
    ? (args.ids as unknown[]).map(String).filter(Boolean)
    : [];
  if (ids.length === 0) {
    return {
      result: { error: "ids required" },
      summary: "מחיקת משימות: חסרים מזהים",
      mutated: false,
    };
  }
  const res = await deleteTasks(ids);
  if (res.error) {
    return {
      result: { error: res.error },
      summary: `מחיקת משימות נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { deleted: ids.length, ids },
    summary: `נמחקו ${ids.length} משימות`,
    mutated: true,
  };
}

async function exec_pipeline_delete_item(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id required" },
      summary: "מחיקת עסקה: חסר מזהה",
      mutated: false,
    };
  }
  const res = await deletePipelineItem(id);
  if (res.error) {
    return {
      result: { error: res.error },
      summary: `מחיקת עסקה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { deleted: true, id },
    summary: "העסקה נמחקה",
    mutated: true,
  };
}

async function exec_meetings_delete(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id required" },
      summary: "מחיקת פגישה: חסר מזהה",
      mutated: false,
    };
  }
  // BUG-014 — same path as the calendar screen: to the Recycle Bin, and out
  // of Google too when the meeting belongs to a connected Google calendar.
  const { deleteEventSynced } = await import("@/lib/google-calendar/label-writes");
  const res = await deleteEventSynced(id);
  if (res.error) {
    return {
      result: { error: res.error },
      summary: `מחיקת פגישה נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: { deleted: true, id },
    summary: "הפגישה נמחקה",
    mutated: true,
  };
}

async function exec_contacts_create(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const fullName = String(args.fullName ?? "").trim();
  if (!fullName) {
    return {
      result: { error: "fullName required" },
      summary: "יצירת איש קשר: חסר שם",
      mutated: false,
    };
  }
  const res = await createContact(
    {
      fullName,
      email: (args.email as string) ?? "",
      phone: (args.phone as string) ?? "",
      company: (args.company as string) ?? "",
      type: (args.type as never) ?? "ליד",
    },
    // Attribution records that the assistant created this one, not a person.
    "ai",
  );
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת איש קשר נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  return {
    result: {
      id: res.data.id,
      fullName: res.data.fullName,
      email: res.data.email,
      phone: res.data.phone,
    },
    summary: `נוצר איש קשר: ${res.data.fullName}`,
    mutated: true,
  };
}

/**
 * Dev Corrections §43 — update an existing contact.
 *
 * Only keys actually present in `args` are forwarded, so a model that sends
 * `{contactId, phone}` changes the phone and nothing else. Passing every field
 * with an empty-string default (as `exec_contacts_create` does, where empty
 * genuinely means "not supplied for a new row") would silently blank the
 * company and email of every contact it touched.
 */
async function exec_contacts_update(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const contactId = String(args.contactId ?? "").trim();
  if (!contactId) {
    return {
      result: { error: "contactId required" },
      summary: "עדכון איש קשר: חסר מזהה",
      mutated: false,
    };
  }

  const patch: Record<string, unknown> = {};
  for (const key of [
    "fullName",
    "email",
    "phone",
    "company",
    "type",
    "status",
  ] as const) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) patch[key] = value.trim();
  }

  if (Object.keys(patch).length === 0) {
    return {
      result: { error: "no fields to update" },
      summary: "עדכון איש קשר: לא צוינו שדות לעדכון",
      mutated: false,
    };
  }

  // Spec 8 §10 — validate the status against the team's own list (it used
  // to be a fixed enum of the six original names). Stored in the team's
  // spelling; an unknown name is refused with the valid ones, so the model
  // can pick a real status instead of inventing a kanban column.
  if (typeof patch.status === "string") {
    const statuses = await listContactStatuses();
    if (statuses.length > 0) {
      const match = matchConfiguredStatus(patch.status, statuses);
      if (!match) {
        const valid = statuses.map((s) => s.name);
        return {
          result: { error: "unknown status", validStatuses: valid },
          summary: `הסטטוס "${patch.status}" לא קיים. סטטוסים זמינים: ${valid.join(", ")}`,
          mutated: false,
        };
      }
      patch.status = match;
    }
  }

  const res = await updateContact(contactId, patch as never);
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "update failed" },
      summary: `עדכון איש קשר נכשל: ${res.error ?? ""}`,
      mutated: false,
    };
  }
  return {
    result: {
      id: res.data.id,
      fullName: res.data.fullName,
      email: res.data.email,
      phone: res.data.phone,
      company: res.data.company,
      status: res.data.status,
    },
    summary: `עודכן איש קשר: ${res.data.fullName}`,
    mutated: true,
  };
}

async function exec_documents_create(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const title = String(args.title ?? "").trim();
  if (!title) {
    return {
      result: { error: "title required" },
      summary: "יצירת מסמך: חסרה כותרת",
      mutated: false,
    };
  }
  const res = await createDocument({
    title,
    status: "טיוטה",
    recipientName: (args.recipientName as string) ?? "",
    recipientEmail: (args.recipientEmail as string) ?? "",
    recipientPhone: (args.recipientPhone as string) ?? "",
    notes: (args.notes as string) ?? "",
  });
  if (res.error || !res.data) {
    return {
      result: { error: res.error ?? "create failed" },
      summary: `יצירת מסמך נכשלה: ${res.error}`,
      mutated: false,
    };
  }
  const origin = siteOrigin();
  const signUrl =
    res.data.signToken && origin
      ? `${origin}/sign/${res.data.signToken}`
      : null;
  return {
    result: {
      id: res.data.id,
      docNumber: res.data.docNumber,
      title: res.data.title,
      signUrl,
      note: "העלה PDF דרך מודול המסמכים לפני שליחה לחתימה.",
    },
    summary: `נוצר מסמך טיוטה: ${res.data.title}`,
    mutated: true,
  };
}

async function exec_documents_get_sign_link(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id required" },
      summary: "קישור חתימה: חסר מזהה מסמך",
      mutated: false,
    };
  }
  const all = await listDocuments();
  const doc = all.find((d) => d.id === id);
  if (!doc) {
    return {
      result: { error: "document not found" },
      summary: "מסמך לא נמצא",
      mutated: false,
    };
  }
  const origin = siteOrigin();
  if (!doc.signToken || !origin) {
    return {
      result: { error: "no sign token or site url" },
      summary: "אין קישור חתימה זמין",
      mutated: false,
    };
  }
  const signUrl = `${origin}/sign/${doc.signToken}`;
  return {
    result: {
      id: doc.id,
      title: doc.title,
      status: doc.status,
      signUrl,
      hasPdf: !!doc.pdfPath,
    },
    summary: `קישור חתימה עבור ${doc.title}`,
    mutated: false,
  };
}

async function exec_documents_send_for_signature(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const id = String(args.id ?? "").trim();
  if (!id) {
    return {
      result: { error: "id required" },
      summary: "שליחה לחתימה: חסר מזהה",
      mutated: false,
    };
  }
  const all = await listDocuments();
  const doc = all.find((d) => d.id === id);
  if (!doc) {
    return {
      result: { error: "document not found" },
      summary: "מסמך לא נמצא",
      mutated: false,
    };
  }
  if (!doc.pdfPath) {
    return {
      result: {
        error: "no_pdf",
        message: "למסמך אין PDF מצורף. העלה קובץ דרך מודול המסמכים תחילה.",
      },
      summary: "לא ניתן לשלוח — חסר PDF",
      mutated: false,
    };
  }
  const origin = siteOrigin();
  if (!doc.signToken || !origin) {
    return {
      result: { error: "no sign token" },
      summary: "אין אסימון חתימה",
      mutated: false,
    };
  }
  const signUrl = `${origin}/sign/${doc.signToken}`;
  const emailNotes = (args.emailNotes as string) ?? doc.emailNotes ?? "";
  const recipientEmail = doc.recipientEmail?.trim();
  const recipientName = doc.recipientName?.trim() || "לקוח";

  const updateRes = await updateDocument(id, {
    status: "ממתין לחתימה",
    emailNotes: emailNotes || undefined,
  });
  if (updateRes.error || !updateRes.data) {
    return {
      result: { error: updateRes.error ?? "update failed" },
      summary: `עדכון סטטוס מסמך נכשל: ${updateRes.error}`,
      mutated: false,
    };
  }

  let emailResult: unknown = { skipped: true, reason: "no recipient email" };
  if (recipientEmail) {
    const subject = `חתימה דיגיטלית: ${doc.title || doc.docNumber}`;
    const text = `שלום ${recipientName},\n\n${emailNotes ? `${emailNotes}\n\n` : ""}נשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${signUrl}\n`;
    const sent = await sendEmail({ to: recipientEmail, subject, text });
    if (sent.sent) {
      emailResult = { sent: true, provider: sent.provider };
    } else {
      emailResult = {
        sent: false,
        mailtoUrl: buildMailtoUrl({ to: recipientEmail, subject, text }),
        reason: sent.reason,
      };
    }
  }

  return {
    result: {
      id: doc.id,
      status: "ממתין לחתימה",
      signUrl,
      email: emailResult,
    },
    summary: `המסמך "${doc.title}" נשלח לחתימה`,
    mutated: true,
  };
}

const HEBREW_MONTHS = [
  "ינו",
  "פבר",
  "מרץ",
  "אפר",
  "מאי",
  "יונ",
  "יול",
  "אוג",
  "ספט",
  "אוק",
  "נוב",
  "דצמ",
];

async function exec_revenue_summary(
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const monthsBack = Math.min(
    12,
    Math.max(1, Number(args.monthsBack ?? 3)),
  );
  const [items, pipelines] = await Promise.all([
    listPipelineItems(),
    listPipelines(),
  ]);
  const byId = new Map(pipelines.map((p) => [p.id, p]));

  const now = new Date();
  const buckets: { key: string; label: string; value: number }[] = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    buckets.push({
      key,
      label: HEBREW_MONTHS[d.getMonth()] ?? key,
      value: 0,
    });
  }
  const bucketMap = new Map(buckets.map((b) => [b.key, b]));

  for (const item of items) {
    const pipeline = byId.get(item.pipelineId);
    if (!pipeline) continue;
    const stage = pipeline.stages.find((s) => s.key === item.stageKey);
    if (!stage || stageOutcome(stage) !== "success") continue;
    if (item.valueAmount == null || item.valueAmount <= 0) continue;
    const when = item.lastStageChangeAt || item.createdAt;
    const monthKey = when.slice(0, 7);
    const bucket = bucketMap.get(monthKey);
    if (bucket) bucket.value += item.valueAmount;
  }

  const chartData = buckets.map((b) => ({
    label: b.label,
    value: Math.round(b.value),
  }));
  const total = chartData.reduce((s, p) => s + p.value, 0);
  const first = chartData[0]?.value ?? 0;
  const last = chartData[chartData.length - 1]?.value ?? 0;
  const growthPercent =
    first > 0 ? Math.round(((last - first) / first) * 100) : last > 0 ? 100 : 0;

  return {
    result: {
      total,
      growthPercent,
      months: chartData,
      chartData,
      currency: "ILS",
    },
    summary: `סיכום הכנסות: ₪${total.toLocaleString("he-IL")} (${monthsBack} חודשים)`,
    mutated: false,
  };
}

/* ===========================================================================
 * Helpers
 * ========================================================================= */

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
