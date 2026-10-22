"use client";

import * as React from "react";
import {
  DEFAULT_SYSTEM_PERMISSIONS,
  MODULE_PERMISSION_OPTIONS,
  PERMISSION_MODULES,
  emptyModulePermissions,
  type ModulePermission,
  type PermissionModuleKey,
  type SystemPermissions,
  type TeamRole,
} from "@/lib/db/team-types";
import {
  createRoleAction,
  deleteRoleAction,
  updateRoleAction,
} from "@/app/dashboard/users/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";

/**
 * "ניהול תפקידים והרשאות" — the role / permission editor. Two-pane layout:
 *  RIGHT (RTL start): existing roles list + "create new role" button.
 *  LEFT  (RTL end):   the selected role's editable name, module permission
 *                     matrix (radio per row), and system-permission
 *                     toggles. Save button persists the patch.
 *
 * System roles (the four seeded defaults) can't be deleted — the RLS
 * delete policy enforces this. They can still be renamed / re-permissioned
 * so the workspace owner has some flex.
 */
export function RoleManagementDialog({
  roles: initialRoles,
  onClose,
  onRolesChange,
}: {
  roles: TeamRole[];
  onClose: () => void;
  onRolesChange: (next: TeamRole[]) => void;
}) {
  const [roles, setRoles] = React.useState<TeamRole[]>(initialRoles);
  const [activeId, setActiveId] = React.useState<string>(
    initialRoles[0]?.id ?? "",
  );
  const [draft, setDraft] = React.useState<TeamRole | null>(
    initialRoles[0] ?? null,
  );
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Track unsaved edits so the Save button can dim until the user actually
  // changed something.
  const [dirty, setDirty] = React.useState(false);
  // Spec 12 — delete-role confirmation gate. The role pending delete
  // is kept in state; the actual `deleteRoleAction` only fires after
  // the user confirms in the dialog. `null` = no confirm open.
  const [pendingDelete, setPendingDelete] = React.useState<TeamRole | null>(
    null,
  );

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pickRole = (r: TeamRole) => {
    setActiveId(r.id);
    setDraft(r);
    setDirty(false);
    setError(null);
  };

  const updateDraft = (patch: Partial<TeamRole>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };

  const updateModulePerm = (
    module: PermissionModuleKey,
    level: ModulePermission,
  ) => {
    setDraft((d) =>
      d
        ? {
            ...d,
            modulePermissions: { ...d.modulePermissions, [module]: level },
          }
        : d,
    );
    setDirty(true);
  };

  const updateSystemPerm = (
    key: keyof SystemPermissions,
    value: boolean,
  ) => {
    setDraft((d) =>
      d
        ? {
            ...d,
            systemPermissions: { ...d.systemPermissions, [key]: value },
          }
        : d,
    );
    setDirty(true);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const res = await updateRoleAction(draft.id, {
      name: draft.name,
      modulePermissions: draft.modulePermissions,
      systemPermissions: draft.systemPermissions,
    });
    setSaving(false);
    if (res.error || !res.data) {
      setError(res.error ?? "שמירה נכשלה");
      return;
    }
    const next = roles.map((r) => (r.id === draft.id ? res.data! : r));
    setRoles(next);
    onRolesChange(next);
    setDirty(false);
  };

  const addRole = async () => {
    setSaving(true);
    setError(null);
    const res = await createRoleAction({
      name: "תפקיד חדש",
      modulePermissions: emptyModulePermissions(),
      systemPermissions: DEFAULT_SYSTEM_PERMISSIONS,
    });
    setSaving(false);
    if (res.error || !res.data) {
      setError(res.error ?? "יצירה נכשלה");
      return;
    }
    const next = [...roles, res.data];
    setRoles(next);
    onRolesChange(next);
    pickRole(res.data);
  };

  const removeRole = async (id: string) => {
    const target = roles.find((r) => r.id === id);
    if (!target || target.isSystem) return;
    setSaving(true);
    const res = await deleteRoleAction(id);
    setSaving(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    const next = roles.filter((r) => r.id !== id);
    setRoles(next);
    onRolesChange(next);
    if (activeId === id) {
      pickRole(next[0] ?? (null as unknown as TeamRole));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex h-[88vh] w-full max-w-[960px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <XGlyph />
          </button>
          <h2 className="flex items-center gap-2 text-[18px] font-bold text-[var(--color-fg)]">
            <span>ניהול תפקידים והרשאות</span>
            <ShieldGlyph />
          </h2>
        </div>

        {/* Body — two-pane: right side = role list, left side = editor */}
        <div className="flex min-h-0 flex-1">
          {/* Roles list (RTL start = right) */}
          <aside className="flex w-[240px] shrink-0 flex-col border-l border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-4">
            <p className="mb-2 text-[12.5px] font-semibold text-[var(--color-fg-muted)]">
              תפקידים קיימים
            </p>
            <div className="scrollbar-modern flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pe-1">
              {roles.map((r) => {
                const active = r.id === activeId;
                return (
                  <div
                    key={r.id}
                    className={[
                      "group flex items-center justify-between rounded-2xl border px-3.5 py-3 text-[14px] font-semibold transition-colors",
                      active
                        ? "border-transparent bg-[var(--color-primary)] text-white shadow-[0_4px_16px_rgba(92,77,255,0.25)]"
                        : "border-[var(--color-border-soft)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      onClick={() => pickRole(r)}
                      className="min-w-0 flex-1 text-right"
                    >
                      <span className="block truncate">{r.name}</span>
                      {r.isSystem && (
                        <span
                          className={[
                            "mt-0.5 block text-[10.5px]",
                            active
                              ? "text-white/70"
                              : "text-[var(--color-fg-subtle)]",
                          ].join(" ")}
                        >
                          תפקיד מערכת
                        </span>
                      )}
                    </button>
                    {!r.isSystem && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(r)}
                        aria-label="מחק תפקיד"
                        className={[
                          "grid h-6 w-6 shrink-0 place-items-center rounded-full transition-colors",
                          active
                            ? "text-white/70 hover:bg-white/15"
                            : "text-[var(--color-fg-subtle)] hover:bg-[#FFE0E2] hover:text-[#FF2056]",
                        ].join(" ")}
                      >
                        <XGlyph />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void addRole()}
              disabled={saving}
              aria-busy={saving || undefined}
              className="relative mt-3 inline-flex h-10 items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--color-primary)] bg-white text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-50"
            >
              <span className={saving ? "invisible" : ""}>
                + צור תפקיד חדש
              </span>
              <ButtonSpinner loading={saving} />
            </button>
          </aside>

          {/* Editor (RTL end = left) */}
          <section className="scrollbar-modern flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
            {!draft ? (
              <p className="m-auto text-center text-[13px] text-[var(--color-fg-muted)]">
                בחר תפקיד מהרשימה
              </p>
            ) : (
              <div className="space-y-6">
                {/* Name + save row — DOM order swapped so the input
                    occupies the RTL start (visual right) and the save
                    button sits at the RTL end (visual left). */}
                <div className="flex items-center gap-3">
                  <input
                    value={draft.name}
                    onChange={(e) => updateDraft({ name: e.target.value })}
                    placeholder="שם תפקיד"
                    className="h-11 flex-1 rounded-xl bg-[var(--color-bg-soft)] px-4 text-right text-[15px] font-semibold text-[var(--color-fg)] outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => void save()}
                    disabled={!dirty || saving}
                    className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[var(--color-primary)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <SaveGlyph />
                    <span>שמור שינויים</span>
                  </button>
                </div>

                {error && (
                  <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[13px] font-medium text-[#FF2056]">
                    {error}
                  </p>
                )}

                {/* Module permission matrix */}
                <div>
                  <h3 className="mb-3 text-[14px] font-bold text-[var(--color-fg)]">
                    הרשאות למסכים (מודולים)
                  </h3>
                  <div className="overflow-hidden rounded-2xl ring-1 ring-[var(--color-border-soft)]">
                    <table className="w-full text-right text-[13.5px]">
                      <thead>
                        <tr className="bg-[var(--color-bg-soft)]/40 text-[var(--color-fg-muted)]">
                          <th className="px-4 py-3 font-semibold">מסך</th>
                          {MODULE_PERMISSION_OPTIONS.map((o) => (
                            <th
                              key={o.value}
                              className="px-4 py-3 text-center font-semibold"
                            >
                              {o.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {PERMISSION_MODULES.map((m) => (
                          <tr
                            key={m.key}
                            className="border-t border-[var(--color-border-soft)]"
                          >
                            <td className="px-4 py-3 font-medium text-[var(--color-fg)]">
                              {m.label}
                            </td>
                            {MODULE_PERMISSION_OPTIONS.map((o) => {
                              const current =
                                draft.modulePermissions[m.key];
                              const checked = current === o.value;
                              return (
                                <td
                                  key={o.value}
                                  className="px-4 py-3 text-center"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateModulePerm(m.key, o.value)
                                    }
                                    aria-label={`${m.label} – ${o.label}`}
                                    className={[
                                      "grid h-5 w-5 place-items-center rounded-full ring-2 transition-colors",
                                      checked
                                        ? "bg-[var(--color-primary)] ring-[var(--color-primary)]"
                                        : "bg-white ring-[var(--color-border)] hover:ring-[var(--color-primary)]",
                                    ].join(" ")}
                                  >
                                    {checked && (
                                      <span className="h-2 w-2 rounded-full bg-white" />
                                    )}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* System permissions */}
                <div>
                  <h3 className="mb-3 text-[14px] font-bold text-[var(--color-fg)]">
                    הרשאות מערכת ופעולות מיוחדות
                  </h3>
                  <div className="space-y-3">
                    <ToggleRow
                      title="ייצוא ויבוא נתונים"
                      subtitle="מאפשר למשתמש להוריד דוחות באקסל/CSV ולהעלות קבצי נתונים בצובר."
                      checked={draft.systemPermissions.export_import}
                      onChange={(v) => updateSystemPerm("export_import", v)}
                    />
                    <ToggleRow
                      title="עריכת ארכיטקטורה והגדרות"
                      subtitle="מאפשר למשתמש ליצור פילוחים ציבוריים, להגדיר פייפליינים וכו׳ — וגם לנהל תפקידים והרשאות (מנהל מערכת)."
                      checked={
                        draft.systemPermissions.architecture_changes
                      }
                      onChange={(v) =>
                        updateSystemPerm("architecture_changes", v)
                      }
                    />
                    <ToggleRow
                      title="צפייה בתובנות AI של הצוות"
                      subtitle="מאפשר למשתמש לעבור בווידג׳ט תובנות ה-AI לתצוגת “צוות” — תובנות משותפות על נתוני החשבון כולו. ללא ההרשאה המשתמש רואה תובנות אישיות בלבד. בעל החשבון רואה תמיד את שתיהן."
                      checked={
                        draft.systemPermissions.view_team_ai_insights
                      }
                      onChange={(v) =>
                        updateSystemPerm("view_team_ai_insights", v)
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
      {/* Spec 12 — confirmation dialog before any role delete. Sits
          on top of the role-management dialog via a higher z-index so
          the underlying list stays visible behind. */}
      {pendingDelete && (
        <div
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingDelete(null);
          }}
          className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            className="dialog-anim-card w-full max-w-[440px] rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-[#FFE0E2] text-[#FF2056]">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              </span>
              <h3 className="text-[18px] font-bold text-[var(--color-fg)]">
                מחיקת תפקיד
              </h3>
            </div>
            <p className="mb-2 text-[14px] text-[var(--color-fg)]">
              האם למחוק את התפקיד{" "}
              <span className="font-bold">{pendingDelete.name}</span>?
            </p>
            <p className="mb-5 text-[12.5px] text-[var(--color-fg-muted)]">
              משתמשים המוקצים לתפקיד זה יעברו לללא תפקיד.
              הפעולה אינה הפיכה.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={saving}
                className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingDelete.id;
                  setPendingDelete(null);
                  await removeRole(id);
                }}
                disabled={saving}
                aria-busy={saving || undefined}
                className="relative h-10 rounded-xl bg-[#FF2056] px-4 text-[13.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <span className={saving ? "invisible" : ""}>מחק תפקיד</span>
                <ButtonSpinner loading={saving} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  // DOM order: text first → visual right (RTL start), toggle second →
  // visual left (RTL end). Matches the design which puts the switch on
  // the row's inline-end edge.
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-[var(--color-border-soft)] bg-white px-4 py-3">
      <div className="min-w-0 flex-1 text-right">
        <p className="text-[14px] font-bold text-[var(--color-fg)]">{title}</p>
        <p className="mt-0.5 text-[12.5px] text-[var(--color-fg-muted)]">
          {subtitle}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        aria-pressed={checked}
        className={[
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors",
          checked
            ? "bg-[var(--color-primary)]"
            : "bg-[var(--color-border)]",
        ].join(" ")}
      >
        <span
          className={[
            "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(15,17,21,0.18)] transition-transform",
            // Knob sits at the LTR start (visual left) when off and slides
            // right to the LTR end when on. Anchoring at `left-0.5` gives
            // direction-independent positioning regardless of the parent's
            // `dir="rtl"` so the switch always reads on / off the same way.
            checked ? "left-0.5 translate-x-[22px]" : "left-0.5",
          ].join(" ")}
        />
      </button>
    </div>
  );
}

function ShieldGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-primary-strong)]"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function SaveGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
