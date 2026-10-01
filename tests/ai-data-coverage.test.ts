import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Contact } from "@/lib/db/contact-types";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task } from "@/lib/db/task-types";
import type { WhatsAppChat, WhatsAppMessage } from "@/lib/db/whatsapp";

/**
 * Client QA (2026-09-30): "make sure the assistant is properly connected to all
 * relevant entities — meetings/calendar, contacts, tasks, WhatsApp
 * conversations. If the information exists inside Label, the assistant should
 * be able to access and use it."
 *
 * Pins what the assistant can now read, and the two boundaries that stay:
 * Google-synced meetings and contact bank details never reach the model.
 */

const listContacts = vi.fn();
const getContact = vi.fn();
const updateContact = vi.fn();
const listTasks = vi.fn();
const listCalendarEvents = vi.fn();
const listCalendarEventsLinkedTo = vi.fn();
const getContactChildren = vi.fn();
const hasFeature = vi.fn();
const listWhatsAppChats = vi.fn();
const getWhatsAppChat = vi.fn();
const findWhatsAppChatByPhone = vi.fn();
const listWhatsAppMessages = vi.fn();
const markWhatsAppChatRead = vi.fn();

vi.mock("@/lib/db/contacts", () => ({
  listContacts: () => listContacts(),
  getContact: (id: string) => getContact(id),
  createContact: vi.fn(),
  updateContact: (...a: unknown[]) => updateContact(...a),
}));
vi.mock("@/lib/db/tasks", () => ({
  listTasks: () => listTasks(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTasks: vi.fn(),
}));
vi.mock("@/lib/db/pipelines", () => ({
  listPipelineItems: async () => [],
  listPipelines: async () => [],
  createPipelineItem: vi.fn(),
  updatePipelineItem: vi.fn(),
  deletePipelineItem: vi.fn(),
}));
vi.mock("@/lib/db/calendars", () => ({
  listCalendarEvents: () => listCalendarEvents(),
  listCalendarEventsLinkedTo: (name: string) => listCalendarEventsLinkedTo(name),
  ensureDefaultCalendar: vi.fn(),
  createCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
}));
vi.mock("@/lib/db/documents", () => ({
  listDocuments: async () => [],
  listDocumentsForContact: async () => [],
  createDocument: vi.fn(),
  updateDocument: vi.fn(),
}));
vi.mock("@/lib/db/contact-children", () => ({
  createContactActivity: vi.fn(),
  getContactChildren: (id: string) => getContactChildren(id),
}));
vi.mock("@/lib/db/whatsapp", () => ({
  listWhatsAppChats: (n: number) => listWhatsAppChats(n),
  getWhatsAppChat: (id: string) => getWhatsAppChat(id),
  findWhatsAppChatByPhone: (p: string) => findWhatsAppChatByPhone(p),
  listWhatsAppMessages: (id: string, n: number) => listWhatsAppMessages(id, n),
  markWhatsAppChatRead: (id: string) => markWhatsAppChatRead(id),
}));
vi.mock("@/lib/entitlements/server", () => ({
  hasFeature: (f: string) => hasFeature(f),
}));
vi.mock("@/lib/db/contact-statuses", () => ({ listContactStatuses: async () => [] }));
vi.mock("@/lib/db/notifications", () => ({}));
vi.mock("@/lib/db/billing", () => ({}));

const { executeToolCall } = await import("@/lib/ai/tools");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await executeToolCall(name, JSON.stringify(args))).result as Json;

const DANA_ID = "c-dana";

function contact(over: Partial<Contact> = {}): Contact {
  return {
    id: DANA_ID,
    fullName: "דנה כהן",
    company: "",
    type: "לקוח",
    email: "dana@example.com",
    phone: "050-123-4567",
    status: "בטיפול",
    linkedProcesses: "",
    hasWhatsapp: true,
    birthday: null,
    customFields: {},
    extendedInfo: {
      city: "תל אביב",
      street: "הרצל 1",
      zip: "",
      fax: "",
      bankName: "בנק",
      bankBranch: "123",
      bankAccount: "999888",
    },
    utm: { platform: "Facebook", source: "camp" } as Contact["utm"],
    createdAt: "2026-08-01T00:00:00.000Z",
    ...over,
  };
}

function event(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: crypto.randomUUID(),
    calendarId: "cal",
    title: "פגישה עם דנה",
    description: "",
    location: "",
    startsAt: "2026-09-02T07:00:00.000Z",
    endsAt: "2026-09-02T08:00:00.000Z",
    allDay: false,
    reminderMinutes: 0,
    linkedEntity: "דנה כהן",
    recurrence: "none",
    recurrenceRule: null,
    availability: "busy",
    externalId: null,
    source: "local",
    sourceCalendarId: null,
    isTask: false,
    meetLink: null,
    participants: [],
    createdAt: "2026-09-01T00:00:00.000Z",
    ...over,
  };
}

function task(over: Partial<Task> = {}): Task {
  return {
    id: crypto.randomUUID(),
    title: "משימה",
    description: "",
    dueDate: null,
    reminderAt: null,
    status: "פתוח" as Task["status"],
    priority: "בינונית" as Task["priority"],
    assignee: "",
    linkedEntity: "",
    linkedContactId: null,
    linkedEntityType: "contact" as Task["linkedEntityType"],
    customFields: {},
    createdAt: "2026-09-01T00:00:00.000Z",
    ...over,
  };
}

const chat: WhatsAppChat = {
  id: "chat-1",
  chatId: "972501234567@c.us",
  displayName: "Dana",
  phone: "972501234567",
  lastMessageAt: "2026-09-29T10:00:00.000Z",
  lastMessageText: "אפשר לקבל הצעת מחיר?",
  unreadCount: 2,
  isGroup: false,
  isFavorite: false,
  contact: { id: DANA_ID, fullName: "דנה כהן", status: "בטיפול", openTaskCount: 0 },
};

function message(over: Partial<WhatsAppMessage> = {}): WhatsAppMessage {
  return {
    id: crypto.randomUUID(),
    externalId: "x",
    direction: "in",
    body: "אפשר לקבל הצעת מחיר?",
    messageType: "chat",
    mediaUrl: null,
    hasMedia: false,
    mediaMimetype: null,
    mediaFilename: null,
    senderName: null,
    ack: null,
    sentAt: "2026-09-29T10:00:00.000Z",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Wednesday 30 Sep 2026, 12:00 Israel. Only Date is faked.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-30T09:00:00.000Z"));
  hasFeature.mockResolvedValue(true);
  getContact.mockResolvedValue(contact());
  listContacts.mockResolvedValue([contact()]);
  listTasks.mockResolvedValue([]);
  listCalendarEvents.mockResolvedValue([]);
  listCalendarEventsLinkedTo.mockResolvedValue([]);
  getContactChildren.mockResolvedValue({
    tasks: [],
    processes: [],
    linkedProcesses: [],
    documents: [],
    activities: [],
    meetings: [],
  });
  findWhatsAppChatByPhone.mockResolvedValue(null);
  getWhatsAppChat.mockResolvedValue(null);
  listWhatsAppChats.mockResolvedValue([]);
  listWhatsAppMessages.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("meetings_list", () => {
  it("returns a weekly meeting on today's occurrence", async () => {
    listCalendarEvents.mockResolvedValue([event({ recurrence: "weekly" })]);
    const r = await call("meetings_list", { range: "today" });
    expect(r.total).toBe(1);
    expect(r.meetings[0].startsAt).toBe("2026-09-30T07:00:00.000Z");
    expect(r.meetings[0].recurring).toBe(true);
  });

  it("never passes Google-synced meetings, and says so without counting them", async () => {
    listCalendarEvents.mockResolvedValue([
      event({ source: "google", startsAt: "2026-09-30T10:00:00.000Z", endsAt: "2026-09-30T11:00:00.000Z" }),
    ]);
    const r = await call("meetings_list", { range: "today" });
    expect(r.meetings).toEqual([]);
    expect(r.note).toMatch(/Google Calendar/);
    // The note is static: nothing in the payload reveals the hidden meeting.
    expect(JSON.stringify(r)).not.toContain("2026-09-30T10:00");
  });

  it("filters by contact and accepts an explicit past range", async () => {
    listCalendarEvents.mockResolvedValue([
      event({ startsAt: "2026-09-22T07:00:00.000Z", endsAt: "2026-09-22T08:00:00.000Z" }),
      event({ linkedEntity: "יוסי", title: "יוסי", startsAt: "2026-09-22T09:00:00.000Z", endsAt: "2026-09-22T10:00:00.000Z" }),
    ]);
    const r = await call("meetings_list", { from: "2026-09-22", to: "2026-09-22", contact: "דנה" });
    expect(r.total).toBe(1);
    expect(r.meetings[0].linkedEntity).toBe("דנה כהן");
  });
});

describe("contacts_search", () => {
  it("finds a dashed stored number from any written form, and returns status", async () => {
    for (const q of ["0501234567", "+972 50 123 4567", "4567"]) {
      const r = await call("contacts_search", { query: q });
      expect(r.contacts.map((c: Json) => c.id)).toEqual([DANA_ID]);
      expect(r.contacts[0].status).toBe("בטיפול");
    }
  });
});

describe("contacts_get", () => {
  it("returns notes, tasks and meetings — without bank details or Google meetings", async () => {
    getContactChildren.mockResolvedValue({
      tasks: [],
      processes: [],
      linkedProcesses: [],
      documents: [{ id: "f", fileName: "חוזה.pdf", filePath: "", sizeBytes: 1, createdAt: "" }],
      activities: [
        { id: "a", author: "Lee", role: "", body: "ביקשה הצעת מחיר", occurredAt: "2026-09-29T08:00:00.000Z" },
      ],
      meetings: [],
    });
    listTasks.mockResolvedValue([
      task({ title: "לשלוח הצעה", linkedContactId: DANA_ID }),
      task({ title: "של מישהו אחר", linkedContactId: "other" }),
    ]);
    listCalendarEventsLinkedTo.mockResolvedValue([
      event({ startsAt: "2026-10-05T07:00:00.000Z", endsAt: "2026-10-05T08:00:00.000Z" }),
      event({ source: "google", title: "GOOGLE", startsAt: "2026-10-06T07:00:00.000Z", endsAt: "2026-10-06T08:00:00.000Z" }),
    ]);
    findWhatsAppChatByPhone.mockResolvedValue(chat);

    const r = await call("contacts_get", { contactId: DANA_ID });

    expect(r.contact.status).toBe("בטיפול");
    expect(r.contact.city).toBe("תל אביב");
    expect(r.notes[0].body).toBe("ביקשה הצעת מחיר");
    expect(r.tasks.map((t: Json) => t.title)).toEqual(["לשלוח הצעה"]);
    expect(r.upcomingMeetings).toHaveLength(1);
    expect(r.uploadedFiles).toEqual(["חוזה.pdf"]);
    // The chat is found by the canonical number, not the dashed one stored.
    expect(findWhatsAppChatByPhone).toHaveBeenCalledWith("972501234567");
    expect(r.whatsapp.unreadCount).toBe(2);

    const payload = JSON.stringify(r);
    expect(payload).not.toContain("999888");
    expect(payload).not.toContain("GOOGLE");
  });
});

describe("WhatsApp", () => {
  it("reads a conversation by contact without marking it read", async () => {
    findWhatsAppChatByPhone.mockResolvedValue(chat);
    listWhatsAppMessages.mockResolvedValue([
      message(),
      message({ direction: "out", body: "בטח, שולח היום" }),
    ]);
    const r = await call("whatsapp_get_conversation", { contactId: DANA_ID });
    expect(r.chat.name).toBe("דנה כהן");
    expect(r.messages.map((m: Json) => m.direction)).toEqual(["in", "out"]);
    expect(markWhatsAppChatRead).not.toHaveBeenCalled();
  });

  it("finds a conversation by a number typed in any format", async () => {
    findWhatsAppChatByPhone.mockResolvedValue(chat);
    await call("whatsapp_get_conversation", { phone: "050-123-4567" });
    expect(findWhatsAppChatByPhone).toHaveBeenCalledWith("972501234567");
  });

  it("lists unread chats with their matched contact", async () => {
    listWhatsAppChats.mockResolvedValue([chat, { ...chat, id: "chat-2", unreadCount: 0 }]);
    const r = await call("whatsapp_list_chats", { unreadOnly: true });
    expect(r.chats.map((c: Json) => c.chatId)).toEqual(["chat-1"]);
    expect(r.chats[0].contact.fullName).toBe("דנה כהן");
  });

  it("stays closed when the plan does not include WhatsApp", async () => {
    hasFeature.mockResolvedValue(false);
    const r = await call("whatsapp_list_chats");
    expect(r.error).toMatch(/not included/);
    expect(listWhatsAppChats).not.toHaveBeenCalled();
  });
});

describe("tasks_list", () => {
  it("filters by contact and assignee", async () => {
    listTasks.mockResolvedValue([
      task({ title: "א", linkedContactId: DANA_ID, assignee: "Lee Levi" }),
      task({ title: "ב", linkedContactId: DANA_ID, assignee: "Oz" }),
      task({ title: "ג", linkedContactId: "other", assignee: "Lee Levi" }),
    ]);
    const r = await call("tasks_list", { contactId: DANA_ID, assignee: "lee" });
    expect(r.tasks.map((t: Json) => t.title)).toEqual(["א"]);
  });
});

describe("contacts_update", () => {
  it("is refused without the user's confirmation", async () => {
    const r = await call("contacts_update", { contactId: DANA_ID, status: "לקוח" });
    expect(updateContact).not.toHaveBeenCalled();
    expect(r).toBeTruthy();
  });
});
