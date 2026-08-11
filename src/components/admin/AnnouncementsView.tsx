"use client";

import * as React from "react";
import {
  AdminButton,
  AdminCard,
  AdminModal,
  AdminTable,
  Field,
  Pill,
  Select,
  Td,
  TextArea,
  TextInput,
  Th,
  Tr,
  formatDate,
  formatNumber,
} from "@/components/admin/AdminUi";
import {
  ANNOUNCEMENT_STATUS_LABEL,
  AUDIENCE_LABEL,
} from "@/lib/superadmin/types";
import type {
  Announcement,
  AnnouncementAudience,
  AnnouncementStatus,
} from "@/lib/superadmin/types";
import {
  deleteAnnouncementAction,
  saveAnnouncementAction,
} from "@/app/admin/(console)/announcements/actions";

const AUDIENCES: AnnouncementAudience[] = [
  "everyone",
  "trial",
  "paying",
  "cancelled",
  "by_plan",
  "specific",
];

const STATUSES: AnnouncementStatus[] = ["draft", "published", "archived"];

type Draft = {
  internalName: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  startsAt: string;
  endsAt: string;
  allowDismiss: boolean;
  audience: AnnouncementAudience;
  audiencePlans: string[];
  audienceTeamIds: string[];
  status: AnnouncementStatus;
};

const EMPTY_DRAFT: Draft = {
  internalName: "",
  message: "",
  ctaText: "",
  ctaUrl: "",
  startsAt: "",
  endsAt: "",
  allowDismiss: true,
  audience: "everyone",
  audiencePlans: [],
  audienceTeamIds: [],
  status: "draft",
};

/** `<input type="datetime-local">` wants `YYYY-MM-DDTHH:mm` in LOCAL time,
 *  while the database stores UTC instants. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function AnnouncementsView({
  announcements,
  plans,
  workspaces,
}: {
  announcements: Announcement[];
  plans: string[];
  workspaces: { id: string; name: string }[];
}) {
  const [editing, setEditing] = React.useState<
    { id: string | null; draft: Draft } | null
  >(null);
  const [confirmDelete, setConfirmDelete] = React.useState<Announcement | null>(
    null,
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const openNew = () => {
    setError(null);
    setEditing({ id: null, draft: EMPTY_DRAFT });
  };

  const openEdit = (a: Announcement) => {
    setError(null);
    setEditing({
      id: a.id,
      draft: {
        internalName: a.internalName,
        message: a.message,
        ctaText: a.ctaText,
        ctaUrl: a.ctaUrl,
        startsAt: toLocalInput(a.startsAt),
        endsAt: toLocalInput(a.endsAt),
        allowDismiss: a.allowDismiss,
        audience: a.audience,
        audiencePlans: a.audiencePlans,
        audienceTeamIds: a.audienceTeamIds,
        status: a.status,
      },
    });
  };

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError(null);
    const d = editing.draft;
    const res = await saveAnnouncementAction(editing.id, {
      internalName: d.internalName,
      message: d.message,
      ctaText: d.ctaText,
      ctaUrl: d.ctaUrl,
      startsAt: fromLocalInput(d.startsAt),
      endsAt: fromLocalInput(d.endsAt),
      allowDismiss: d.allowDismiss,
      audience: d.audience,
      audiencePlans: d.audiencePlans,
      audienceTeamIds: d.audienceTeamIds,
      status: d.status,
    });
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setEditing(null);
  };

  const remove = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    setError(null);
    const res = await deleteAnnouncementAction(confirmDelete.id);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setConfirmDelete(null);
  };

  const patch = (p: Partial<Draft>) =>
    setEditing((e) => (e ? { ...e, draft: { ...e.draft, ...p } } : e));

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">הודעות מערכת</h1>
          <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
            באנרים המוצגים ללקוחות בתוך Label.
          </p>
        </div>
        <AdminButton variant="primary" onClick={openNew}>
          יצירת הודעה
        </AdminButton>
      </header>

      <AdminCard>
        <AdminTable
          empty="אין הודעות להצגה."
          head={
            <>
              <Th>הודעה</Th>
              <Th>סטטוס</Th>
              <Th>קהל יעד</Th>
              <Th>התחלה</Th>
              <Th>סיום</Th>
              <Th align="end">צפיות</Th>
              <Th align="end">סגירות</Th>
              <Th>פעולות</Th>
            </>
          }
        >
          {announcements.map((a) => (
            <Tr key={a.id}>
              <Td>
                <span className="block font-medium">{a.internalName}</span>
                <span className="block max-w-sm truncate text-[12px] text-[var(--color-fg-muted)]">
                  {a.message}
                </span>
              </Td>
              <Td>
                <Pill
                  tone={
                    a.status === "published"
                      ? "green"
                      : a.status === "archived"
                        ? "neutral"
                        : "amber"
                  }
                >
                  {ANNOUNCEMENT_STATUS_LABEL[a.status]}
                </Pill>
              </Td>
              <Td>{AUDIENCE_LABEL[a.audience]}</Td>
              <Td>{a.startsAt ? formatDate(a.startsAt) : "מיידי"}</Td>
              <Td>{a.endsAt ? formatDate(a.endsAt) : "ללא"}</Td>
              <Td align="end">{formatNumber(a.viewCount)}</Td>
              <Td align="end">{formatNumber(a.dismissCount)}</Td>
              <Td>
                <div className="flex gap-1.5">
                  <AdminButton variant="ghost" onClick={() => openEdit(a)}>
                    עריכה
                  </AdminButton>
                  <AdminButton
                    variant="ghost"
                    onClick={() => setConfirmDelete(a)}
                  >
                    מחיקה
                  </AdminButton>
                </div>
              </Td>
            </Tr>
          ))}
        </AdminTable>
      </AdminCard>

      {editing && (
        <AdminModal
          wide
          title={editing.id ? "עריכת הודעה" : "יצירת הודעה"}
          onClose={() => setEditing(null)}
          footer={
            <>
              <AdminButton variant="primary" onClick={save} disabled={busy}>
                {busy ? "שומר…" : "שמירה"}
              </AdminButton>
              <AdminButton onClick={() => setEditing(null)} disabled={busy}>
                ביטול
              </AdminButton>
            </>
          }
        >
          <div className="space-y-3">
            <Field label="שם פנימי" hint="גלוי למנהלי Label בלבד.">
              <TextInput
                value={editing.draft.internalName}
                onChange={(e) => patch({ internalName: e.target.value })}
              />
            </Field>

            <Field label="הודעה" hint="הטקסט שיוצג ללקוחות בבאנר.">
              <TextArea
                value={editing.draft.message}
                onChange={(e) => patch({ message: e.target.value })}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="טקסט כפתור (אופציונלי)">
                <TextInput
                  value={editing.draft.ctaText}
                  onChange={(e) => patch({ ctaText: e.target.value })}
                />
              </Field>
              <Field label="קישור (אופציונלי)">
                <TextInput
                  dir="ltr"
                  placeholder="https://…"
                  value={editing.draft.ctaUrl}
                  onChange={(e) => patch({ ctaUrl: e.target.value })}
                />
              </Field>
              <Field label="תאריך התחלה" hint="ריק = מוצג מיד עם הפרסום.">
                <TextInput
                  type="datetime-local"
                  value={editing.draft.startsAt}
                  onChange={(e) => patch({ startsAt: e.target.value })}
                />
              </Field>
              <Field label="תאריך סיום" hint="ריק = ללא תאריך סיום.">
                <TextInput
                  type="datetime-local"
                  value={editing.draft.endsAt}
                  onChange={(e) => patch({ endsAt: e.target.value })}
                />
              </Field>
            </div>

            <Field label="אפשר לסגור">
              <Select
                value={editing.draft.allowDismiss ? "yes" : "no"}
                onChange={(e) =>
                  patch({ allowDismiss: e.target.value === "yes" })
                }
              >
                <option value="yes">כן</option>
                <option value="no">לא</option>
              </Select>
            </Field>

            <Field label="קהל יעד">
              <Select
                value={editing.draft.audience}
                onChange={(e) =>
                  patch({ audience: e.target.value as AnnouncementAudience })
                }
              >
                {AUDIENCES.map((a) => (
                  <option key={a} value={a}>
                    {AUDIENCE_LABEL[a]}
                  </option>
                ))}
              </Select>
            </Field>

            {editing.draft.audience === "by_plan" && (
              <Field label="חבילות">
                <MultiPicker
                  options={plans.map((p) => ({ id: p, name: p }))}
                  selected={editing.draft.audiencePlans}
                  onChange={(ids) => patch({ audiencePlans: ids })}
                  emptyText="לא נמצאו חבילות."
                />
              </Field>
            )}

            {editing.draft.audience === "specific" && (
              <Field label="חברות">
                <MultiPicker
                  options={workspaces}
                  selected={editing.draft.audienceTeamIds}
                  onChange={(ids) => patch({ audienceTeamIds: ids })}
                  searchable
                  emptyText="לא נמצאו חברות."
                />
              </Field>
            )}

            <Field
              label="סטטוס"
              hint="הודעה מוצגת ללקוחות רק כאשר הסטטוס הוא 'פורסם'."
            >
              <Select
                value={editing.draft.status}
                onChange={(e) =>
                  patch({ status: e.target.value as AnnouncementStatus })
                }
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {ANNOUNCEMENT_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>

            {/* A live preview of the exact banner customers will see — the
                message is going out to every customer, so seeing it in situ
                before publishing matters. */}
            <div>
              <p className="mb-1.5 text-[13px] font-medium">תצוגה מקדימה</p>
              <div className="flex items-center gap-3 rounded-xl bg-[var(--color-primary-bg)] px-4 py-2.5 text-[13px] text-[var(--color-fg)]">
                <span className="flex-1">
                  {editing.draft.message || "תוכן ההודעה יופיע כאן"}
                </span>
                {editing.draft.ctaText && (
                  <span className="rounded-lg bg-white px-3 py-1 text-[12px] font-medium">
                    {editing.draft.ctaText}
                  </span>
                )}
                {editing.draft.allowDismiss && (
                  <span className="text-[var(--color-fg-muted)]">✕</span>
                )}
              </div>
            </div>
          </div>

          {error && (
            <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>
          )}
        </AdminModal>
      )}

      {confirmDelete && (
        <AdminModal
          title="מחיקת הודעה"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <AdminButton variant="primary" onClick={remove} disabled={busy}>
                {busy ? "מוחק…" : "מחיקה"}
              </AdminButton>
              <AdminButton
                onClick={() => setConfirmDelete(null)}
                disabled={busy}
              >
                ביטול
              </AdminButton>
            </>
          }
        >
          <p className="text-[13px]">
            למחוק את ההודעה &quot;{confirmDelete.internalName}&quot;? הפעולה
            אינה הפיכה ותירשם ביומן הפעילות.
          </p>
          {error && (
            <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>
          )}
        </AdminModal>
      )}
    </div>
  );
}

/** Checkbox list with an optional filter — the workspace list can be long. */
function MultiPicker({
  options,
  selected,
  onChange,
  searchable,
  emptyText,
}: {
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
  searchable?: boolean;
  emptyText: string;
}) {
  const [term, setTerm] = React.useState("");
  const visible = term
    ? options.filter((o) =>
        o.name.toLowerCase().includes(term.trim().toLowerCase()),
      )
    : options;

  const toggle = (id: string) =>
    onChange(
      selected.includes(id)
        ? selected.filter((s) => s !== id)
        : [...selected, id],
    );

  return (
    <div className="rounded-[10px] border border-[var(--color-border)] p-2">
      {searchable && (
        <TextInput
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="סינון…"
          className="mb-2"
        />
      )}
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {visible.length === 0 && (
          <p className="px-1 py-2 text-[12px] text-[var(--color-fg-muted)]">
            {emptyText}
          </p>
        )}
        {visible.map((o) => (
          <label
            key={o.id}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-[13px] hover:bg-[var(--color-bg-soft)]"
          >
            <input
              type="checkbox"
              checked={selected.includes(o.id)}
              onChange={() => toggle(o.id)}
            />
            <span className="truncate">{o.name}</span>
          </label>
        ))}
      </div>
      {selected.length > 0 && (
        <p className="mt-1.5 px-1 text-[12px] text-[var(--color-fg-muted)]">
          נבחרו {selected.length}
        </p>
      )}
    </div>
  );
}
