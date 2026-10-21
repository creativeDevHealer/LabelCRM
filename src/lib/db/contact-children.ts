import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { buildStorageObjectKey, UPLOAD_FAILED_MESSAGE } from "@/lib/storage-key";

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
  if (!(await crmReadAllowed())) {
    return {
      tasks: [],
      processes: [],
      linkedProcesses: [],
      documents: [],
      activities: [],
      meetings: [],
    };
  }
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
    // Pull from the global `tasks` table where the task is linked to this
    // contact. The historic `contact_tasks` table is no longer the source
    // of truth — tasks created via the contact drawer's "Add Task" quick
    // action (TaskFormDialog) write to `public.tasks` with
    // `linked_contact_id`, so reading from contact_tasks made those new
    // rows invisible here.
    supabase
      .from("tasks")
      .select("id, title, description, status, due_date, created_at")
      .eq("linked_contact_id", contactId)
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
    empty.tasks = tasks.data.map(
      (r: {
        id: string;
        title: string;
        description: string | null;
        status: string | null;
        due_date: string | null;
        created_at: string;
      }) => {
        // Subtitle: prefer the due date (the most actionable info on a
        // task card), fall back to status, fall back to a short prefix
        // of the description so the card never looks blank.
        const due = r.due_date ?? "";
        const status = r.status ?? "";
        const desc = (r.description ?? "").trim();
        const subtitle = due
          ? due.replace("T", " ")
          : status
            ? status
            : desc.length > 60
              ? `${desc.slice(0, 60)}…`
              : desc;
        return {
          id: r.id,
          title: r.title,
          subtitle,
          // Treat "הושלם" / "בוטל" as terminal; the EntityCard doesn't
          // currently render this, but the field is required by the
          // ContactTask type.
          done: status === "הושלם" || status === "בוטל",
          createdAt: r.created_at,
        };
      },
    );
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
  // The storage key never contains the raw filename: Supabase Storage
  // rejects non-ASCII keys ("Invalid key"), which is why Hebrew filenames
  // used to fail (this line used to keep \u0590-\u05FF in the key on
  // purpose). The original name is stored on the row (`file_name`) for
  // display and as the download name.
  const path = buildStorageObjectKey([userId, contactId], file.name);
  const { error: upErr } = await supabase.storage
    .from("contact-documents")
    .upload(path, file, {
      upsert: false,
      contentType: file.type || "application/octet-stream",
    });
  if (upErr) {
    console.error("[contact-documents] upload failed", path, upErr.message);
    return { error: UPLOAD_FAILED_MESSAGE };
  }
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
  if (error || !data) {
    // Don't leave an orphan object behind when the row couldn't be saved.
    await supabase.storage.from("contact-documents").remove([path]);
    console.error("[contact-documents] row insert failed", error?.message);
    return { error: "שמירת הקובץ נכשלה. נסו שוב." };
  }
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

/* ---------------- Unlink helpers ----------------
 * Each of the contact_* tables exists solely to link an entity to a single
 * contact, so "unlink" semantically equals "delete the row." Tasks live in
 * the global `tasks` table and have their FK cleared via updateTaskAction
 * instead — those use a different path on the caller side.
 */

export async function deleteContactProcessRow(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase.from("contact_processes").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

export async function deleteContactMeetingRow(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase.from("contact_meetings").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

export async function deleteContactLinkedProcessRow(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("contact_linked_processes")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/** Removes the contact-document row AND the underlying storage object.
 *  Returns first error encountered (storage error is non-fatal — the row
 *  is already gone). */
export async function deleteContactDocumentRow(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  // Look up the file_path so we can also remove the storage object.
  const { data: row } = await supabase
    .from("contact_documents")
    .select("file_path")
    .eq("id", id)
    .maybeSingle();
  const { error } = await supabase
    .from("contact_documents")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  if (row?.file_path) {
    // Best-effort: don't surface storage-cleanup failures since the row
    // is already gone and the orphan blob can be reaped later.
    await supabase.storage.from("contact-documents").remove([row.file_path]);
  }
  return {};
}

/**
 * Spec 8 — sign a temporary read URL for a contact document so the
 * UI can Open / Download it. The bucket is private; this helper is
 * the only way clients can hand the storage object to the browser.
 *
 * `expiresIn` is bounded to 1 minute by default so URLs that leak
 * through screenshots / sharing become invalid quickly. Callers that
 * need a longer-lived URL (cron exports, etc.) should pass a higher
 * value explicitly.
 */
export async function signContactDocumentUrl(
  id: string,
  expiresIn = 60,
): Promise<{ url?: string; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data: row, error: rowErr } = await supabase
    .from("contact_documents")
    .select("file_path")
    .eq("id", id)
    .maybeSingle();
  if (rowErr) return { error: rowErr.message };
  if (!row?.file_path) return { error: "לא נמצא" };
  const { data, error } = await supabase.storage
    .from("contact-documents")
    .createSignedUrl(row.file_path, expiresIn);
  if (error || !data?.signedUrl) {
    return { error: error?.message ?? "יצירת קישור נכשלה" };
  }
  return { url: data.signedUrl };
}
