/**
 * Contacts grid view preferences — custom column definitions, persisted per
 * user in `profiles.contacts_view_prefs`. localStorage is a fast cache so
 * columns survive refresh without waiting on the network.
 */

import { createClient } from "@/lib/supabase/client";

export type CustomFieldType = "text" | "number" | "date";

export type CustomFieldDef = {
  id: string;
  label: string;
  type: CustomFieldType;
};

export type ContactsViewPreferences = {
  customFields: CustomFieldDef[];
  columnOrder?: string[];
};

const STORAGE_PREFIX = "label:contacts-view:";
const GLOBAL_STORAGE_KEY = "labelcrm-contact-custom-fields";

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

const FIELD_TYPES = new Set<CustomFieldType>(["text", "date", "number"]);

function isCustomFieldDef(value: unknown): value is CustomFieldDef {
  if (!value || typeof value !== "object") return false;
  const f = value as CustomFieldDef;
  return (
    typeof f.id === "string" &&
    typeof f.label === "string" &&
    FIELD_TYPES.has(f.type)
  );
}

function normalize(value: unknown): ContactsViewPreferences {
  const v = (value ?? {}) as Partial<ContactsViewPreferences>;
  const customFields = Array.isArray(v.customFields)
    ? v.customFields.filter(isCustomFieldDef)
    : [];
  const columnOrder = Array.isArray(v.columnOrder)
    ? v.columnOrder.filter((s) => typeof s === "string")
    : undefined;
  return { customFields, columnOrder };
}

export function mergeCustomFieldDefs(
  ...lists: (CustomFieldDef[] | undefined | null)[]
): CustomFieldDef[] {
  const byId = new Map<string, CustomFieldDef>();
  for (const list of lists) {
    for (const field of list ?? []) {
      if (isCustomFieldDef(field)) byId.set(field.id, field);
    }
  }
  return [...byId.values()];
}

export function readCachedContactsViewPreferences(
  userId?: string,
): ContactsViewPreferences | null {
  if (typeof window === "undefined") return null;
  try {
    if (userId) {
      const raw = window.localStorage.getItem(storageKey(userId));
      if (raw) return normalize(JSON.parse(raw));
    }
    const globalRaw = window.localStorage.getItem(GLOBAL_STORAGE_KEY);
    return globalRaw ? normalize(JSON.parse(globalRaw)) : null;
  } catch {
    return null;
  }
}

export async function fetchContactsViewPreferences(
  userId: string,
): Promise<ContactsViewPreferences | null> {
  if (!userId) return null;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("contacts_view_prefs")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.error("fetchContactsViewPreferences:", error.message);
    return null;
  }
  if (!data) return null;
  return normalize(data.contacts_view_prefs);
}

export async function saveContactsViewPreferences(
  userId: string | null | undefined,
  prefs: ContactsViewPreferences,
): Promise<{ error?: string }> {
  const normalized = normalize(prefs);

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        GLOBAL_STORAGE_KEY,
        JSON.stringify(normalized),
      );
      if (userId) {
        window.localStorage.setItem(
          storageKey(userId),
          JSON.stringify(normalized),
        );
      }
    } catch {
      /* quota / private mode */
    }
  }

  if (!userId) return {};

  const supabase = createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ contacts_view_prefs: normalized })
    .eq("id", userId);

  if (error) {
    console.error("saveContactsViewPreferences:", error.message);
    return { error: error.message };
  }

  return {};
}

export async function resolveContactsViewUserId(
  serverUserId?: string,
): Promise<string> {
  if (serverUserId) return serverUserId;
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? "";
}
