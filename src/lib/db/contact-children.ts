import { createClient } from "@/lib/supabase/server";

export type ContactTask = {
  id: string;
  title: string;
  subtitle: string;
  done: boolean;
  createdAt: string;
};

export type ContactProcess = {
  id: string;
  title: string;
  subtitle: string;
  createdAt: string;
};

export type ContactLinkedProcess = {
  id: string;
  name: string;
  createdAt: string;
};

export type ContactDocument = {
  id: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
};

export type ContactActivity = {
  id: string;
  author: string;
  role: string;
  body: string;
  occurredAt: string;
};

export type ContactMeeting = {
  id: string;
  title: string;
  detail: string;
  createdAt: string;
};

export type ContactChildren = {
  tasks: ContactTask[];
  processes: ContactProcess[];
  linkedProcesses: ContactLinkedProcess[];
  documents: ContactDocument[];
  activities: ContactActivity[];
  meetings: ContactMeeting[];
};

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

export async function getContactChildren(
  contactId: string,
): Promise<ContactChildren> {
  const supabase = await createClient();
  const empty: ContactChildren = {
    tasks: [],
    processes: [],
    linkedProcesses: [],
    documents: [],
    activities: [],
    meetings: [],
  };

  const [tasks, processes, linked, docs, acts, meetings] = await Promise.all([
    supabase
      .from("contact_tasks")
      .select("id, title, subtitle, done, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false }),
    supabase
      .from("contact_processes")
      .select("id, title, subtitle, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false }),
    supabase
      .from("contact_linked_processes")
      .select("id, name, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false }),
    supabase
      .from("contact_documents")
      .select("id, file_name, file_path, size_bytes, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false }),
    supabase
      .from("contact_activities")
      .select("id, author, role, body, occurred_at")
      .eq("contact_id", contactId)
      .order("occurred_at", { ascending: false }),
    supabase
      .from("contact_meetings")
      .select("id, title, detail, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false }),
  ]);

  if (tasks.data) {
    empty.tasks = tasks.data.map((r) => ({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      done: r.done,
      createdAt: r.created_at,
    }));
  }
  if (processes.data) {
    empty.processes = processes.data.map((r) => ({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      createdAt: r.created_at,
    }));
  }
  if (linked.data) {
    empty.linkedProcesses = linked.data.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
    }));
  }
  if (docs.data) {
    empty.documents = docs.data.map((r) => ({
      id: r.id,
      fileName: r.file_name,
      filePath: r.file_path,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
    }));
  }
  if (acts.data) {
    empty.activities = acts.data.map((r) => ({
      id: r.id,
      author: r.author,
      role: r.role,
      body: r.body,
      occurredAt: r.occurred_at,
    }));
  }
  if (meetings.data) {
    empty.meetings = meetings.data.map((r) => ({
      id: r.id,
      title: r.title,
      detail: r.detail,
      createdAt: r.created_at,
    }));
  }

  return empty;
}

export async function createContactTask(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactTask; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_tasks")
    .insert({ user_id: userId, contact_id: contactId, title, subtitle })
    .select("id, title, subtitle, done, created_at")
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return {
    data: {
      id: data.id,
      title: data.title,
      subtitle: data.subtitle,
      done: data.done,
      createdAt: data.created_at,
    },
  };
}

export async function createContactProcess(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactProcess; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_processes")
    .insert({ user_id: userId, contact_id: contactId, title, subtitle })
    .select("id, title, subtitle, created_at")
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return {
    data: {
      id: data.id,
      title: data.title,
      subtitle: data.subtitle,
      createdAt: data.created_at,
    },
  };
}

export async function createContactMeeting(
  contactId: string,
  title: string,
  detail = "",
): Promise<{ data?: ContactMeeting; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_meetings")
    .insert({ user_id: userId, contact_id: contactId, title, detail })
    .select("id, title, detail, created_at")
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return {
    data: {
      id: data.id,
      title: data.title,
      detail: data.detail,
      createdAt: data.created_at,
    },
  };
}

export async function createContactActivity(
  contactId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: ContactActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {
    user_id: userId,
    contact_id: contactId,
    body,
    author,
    role,
  };
  if (occurredAt) row.occurred_at = occurredAt;
  const { data, error } = await supabase
    .from("contact_activities")
    .insert(row)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "הוספה נכשלה" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function updateContactActivity(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: ContactActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.body !== undefined) row.body = patch.body;
  if (patch.occurredAt !== undefined) row.occurred_at = patch.occurredAt;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_activities")
    .update(row)
    .eq("id", id)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function deleteContactActivity(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("contact_activities")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

export async function uploadContactDocument(
  contactId: string,
  file: File,
): Promise<{ data?: ContactDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const safeName = file.name.replace(/[^a-zA-Z0-9._\u0590-\u05FF-]/g, "_");
  const path = `${userId}/${contactId}/${Date.now()}_${safeName}`;
  const { error: upErr } = await supabase.storage
    .from("contact-documents")
    .upload(path, file, { upsert: false });
  if (upErr) return { error: upErr.message };
  const { data, error } = await supabase
    .from("contact_documents")
    .insert({
      user_id: userId,
      contact_id: contactId,
      file_name: file.name,
      file_path: path,
      size_bytes: file.size,
    })
    .select("id, file_name, file_path, size_bytes, created_at")
    .single();
  if (error || !data) return { error: error?.message ?? "שמירת מטא-דאטה נכשלה" };
  return {
    data: {
      id: data.id,
      fileName: data.file_name,
      filePath: data.file_path,
      sizeBytes: data.size_bytes,
      createdAt: data.created_at,
    },
  };
}
