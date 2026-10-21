/** Client-safe team-management types (no server imports). */

/** Permission level granted to a role for a single module. */
export type ModulePermission = "none" | "view" | "edit";

/** Modules that participate in the per-role permission matrix. The keys
 *  match the route segments under /dashboard. Add a new key here when a
 *  new module needs role-scoped access. */
export const PERMISSION_MODULES = [
  { key: "dashboard", label: "לוח בקרה" },
  { key: "contacts", label: "אנשי קשר" },
  { key: "tasks", label: "משימות" },
  { key: "pipeline", label: "פייפליין מכירות" },
  { key: "documents", label: "מסמכים" },
  { key: "calendar", label: "יומן פגישות" },
] as const;

export type PermissionModuleKey = (typeof PERMISSION_MODULES)[number]["key"];

export const MODULE_PERMISSION_OPTIONS: {
  value: ModulePermission;
  label: string;
}[] = [
  { value: "none", label: "ללא גישה" },
  { value: "view", label: "צפייה בלבד" },
  { value: "edit", label: "צפייה ועריכה" },
];

export type SystemPermissions = {
  /** Bulk export to CSV / Excel and import from spreadsheet. */
  export_import: boolean;
  /** Edit "architecture" — pipelines, segments, custom fields, settings. */
  architecture_changes: boolean;
  /** "צפייה בתובנות AI של הצוות" — see the shared Team AI insights. Seeded
   *  ON for the system admin role, OFF for every other role (migration
   *  20261023130000). The team owner always has it regardless of role. */
  view_team_ai_insights: boolean;
};

export const DEFAULT_SYSTEM_PERMISSIONS: SystemPermissions = {
  export_import: false,
  architecture_changes: false,
  view_team_ai_insights: false,
};

/** Initial per-module map for new custom roles — everything starts at "none"
 *  so the role-builder has an explicit baseline rather than implicit
 *  "missing key = no access." */
export function emptyModulePermissions(): Record<
  PermissionModuleKey,
  ModulePermission
> {
  return {
    dashboard: "none",
    contacts: "none",
    tasks: "none",
    pipeline: "none",
    documents: "none",
    calendar: "none",
  };
}

export type TeamRole = {
  id: string;
  name: string;
  isSystem: boolean;
  modulePermissions: Record<PermissionModuleKey, ModulePermission>;
  systemPermissions: SystemPermissions;
  createdAt: string;
};

export type TeamRoleInput = {
  name?: string;
  modulePermissions?: Record<PermissionModuleKey, ModulePermission>;
  systemPermissions?: SystemPermissions;
};

/**
 * Spec 11 — user status is binary: Active or Inactive. The legacy
 * `on_hold`, `pending`, and `suspended` values still appear in old
 * DB rows; `normalizeStatus()` projects them onto `inactive` so the
 * UI never has to know about the deprecated buckets.
 */
export type TeamMemberStatus = "active" | "inactive";

export type TeamMemberStatusPersisted =
  | "active"
  | "inactive"
  | "on_hold"
  | "pending"
  | "suspended";

/**
 * The value written to `team_members.status` for a UI status.
 *
 * The column's check constraint (20260607120000) allows
 * active / on_hold / pending / suspended — not `inactive`. Writing the UI
 * value verbatim made every "deactivate" click fail the constraint, and the
 * grid swallowed the error, so a user the owner thought they had deactivated
 * stayed active and kept being billed. `suspended` reads back as `inactive`
 * through `normalizeStatus`.
 */
export function toPersistedStatus(
  s: TeamMemberStatus,
): "active" | "suspended" {
  return s === "active" ? "active" : "suspended";
}

/** Project a possibly-legacy status value onto the new binary set. */
export function normalizeStatus(
  s: TeamMemberStatusPersisted | string | null | undefined,
): TeamMemberStatus {
  return s === "active" ? "active" : "inactive";
}

/**
 * Status options shown in the user-management pill's dropdown menu.
 * `dot` is the small circle to the right of each option in the menu;
 * `pillBg` / `pillFg` are the colours of the chip rendered in the grid
 * cell once that status is selected. Kept in one place so the grid pill
 * and the menu dot can never drift out of sync.
 */
export const TEAM_MEMBER_STATUS_OPTIONS: {
  value: TeamMemberStatus;
  label: string;
  dot: string;
  pillBg: string;
  pillFg: string;
}[] = [
  {
    value: "active",
    label: "פעיל",
    dot: "#A6E22D",
    pillBg: "#DEF56A",
    pillFg: "#3C5400",
  },
  {
    value: "inactive",
    label: "לא פעיל",
    dot: "#CBD5E1",
    pillBg: "#E5E7EB",
    pillFg: "#475569",
  },
];

/** Convenience lookup for a status by value (label, colors). Falls back
 *  to the inactive row when an unknown legacy value sneaks in. */
export function teamStatusMeta(s: TeamMemberStatus) {
  return (
    TEAM_MEMBER_STATUS_OPTIONS.find((o) => o.value === s) ??
    TEAM_MEMBER_STATUS_OPTIONS[1]
  );
}

export type TeamMember = {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  avatarUrl: string;
  roleId: string | null;
  /** Cached role label, refreshed when role_id changes. */
  roleName: string;
  status: TeamMemberStatus;
  lastLoginAt: string | null;
  createdAt: string;
  /** Spec 11.4 — soft-delete / deactivation timestamp. Null while
   *  the user is active; set when the status transitions to inactive
   *  or the row is archived. */
  removedAt: string | null;
  /** Spec 11.3 — legacy "email verified" flag stored on the row.
   *
   *  RESOLVED (Phase 1): the management grid no longer surfaces this
   *  field directly. The "status" chip is driven entirely by
   *  `invitationAccepted` (see below) — i.e. "verified" for a team
   *  member means "accepted the invitation to this workspace", which
   *  is the only signal the admin can actually observe (they can't
   *  see the member's inbox). This boolean is kept for backwards
   *  compatibility with older rows / imports but is not authoritative
   *  for the UI. */
  emailVerified: boolean;
  /** Timestamp of the last invitation/verification email sent — drives
   *  the "Resend Invitation" 60-second cooldown on the client. Stamped
   *  by `resendVerificationEmailAction`. */
  verificationSentAt: string | null;
  /** Derived (NOT stored on team_members) — true when the team
   *  member has either accepted an invitation to this workspace OR
   *  is the workspace owner themselves. False means an invitation
   *  is still pending (or none was ever sent — both render as
   *  "ממתינה" in the grid). Computed by `listTeamMembers` against
   *  `team_invitations.accepted_at`. */
  invitationAccepted: boolean;
  /** BUG-005 — invited but has not joined yet. Such a row is NOT an active
   *  user: it is never billed as a seat, cannot be assigned work, and its
   *  only management action is "בטל הזמנה". `status` is projected to
   *  `inactive` for these rows so every "is active?" check agrees; the grid
   *  renders a distinct "ממתין להצטרפות" pill instead of the status menu.
   *  Computed by the DAL (roster status 'pending', or a legacy unlinked row
   *  whose invitation is still outstanding). */
  invitationPending: boolean;
};

/**
 * The minimum a person-picker needs to render a row.
 *
 * Both a CRM contact and a team member are pickable "people" in the pipeline
 * UI, but they answer different questions — who the deal is *with* versus who
 * is *working* it. The pickers were built around `Contact`, which is how the
 * "מטפל" (assignee) field ended up offering customers as the people
 * responsible for a project. This shape lets one picker serve both without
 * either source having to pretend to be the other.
 */
export type PersonOption = {
  id: string;
  fullName: string;
  /** Second line in the menu — company for a contact, role for a member. */
  subtitle: string;
  phone: string;
  email: string;
};

/** Team members who may be assigned work: active, and actually in the team. */
export function assignableMembers(members: TeamMember[]): PersonOption[] {
  return members
    .filter((m) => m.status === "active" && m.fullName.trim())
    .map((m) => ({
      id: m.id,
      fullName: m.fullName,
      subtitle: m.roleName,
      phone: m.phone,
      email: m.email,
    }));
}

export type TeamMemberInput = {
  fullName?: string;
  email?: string;
  phone?: string;
  avatarUrl?: string;
  roleId?: string | null;
  roleName?: string;
  status?: TeamMemberStatus;
  /** Spec 11.4 — set when transitioning to inactive (a deactivation
   *  date). Pass `null` to revert. */
  removedAt?: string | null;
  emailVerified?: boolean;
  verificationSentAt?: string | null;
};

/* ===========================================================================
 * Table columns for the User Management grid. Mirrors the *_COLUMNS const in
 * the other modules so UsersView can use the same toolbar (sort by, hide
 * columns, filter, group) without per-view ad-hoc lists.
 * ========================================================================= */

export type UserColKey =
  | "fullName"
  | "email"
  | "phone"
  | "roleName"
  | "permissions"
  | "lastLoginAt"
  | "status"
  | "emailVerified"
  | "createdAt"
  | "removedAt";

export const USER_COLUMNS: { key: UserColKey; label: string }[] = [
  { key: "fullName", label: "משתמש" },
  { key: "email", label: "אימייל" },
  { key: "emailVerified", label: "סטטוס הזמנה" },
  { key: "phone", label: "טלפון" },
  { key: "roleName", label: "תפקיד" },
  { key: "permissions", label: "הרשאות גישה" },
  { key: "lastLoginAt", label: "כניסה אחרונה" },
  { key: "status", label: "סטטוס" },
  { key: "createdAt", label: "תאריך הוספה" },
  { key: "removedAt", label: "תאריך הסרה" },
];

/** Hebrew status labels for inline display in the grid. Derived from
 *  TEAM_MEMBER_STATUS_OPTIONS so adding a status only needs touching
 *  the options array. */
export const TEAM_STATUS_LABEL: Record<TeamMemberStatus, string> =
  Object.fromEntries(
    TEAM_MEMBER_STATUS_OPTIONS.map((o) => [o.value, o.label]),
  ) as Record<TeamMemberStatus, string>;

/** BUG-005 — label for a roster row whose invitation has not been accepted.
 *  Deliberately not one of TEAM_MEMBER_STATUS_OPTIONS: it is not a state the
 *  owner can pick (activating an invitee by hand would bill them before they
 *  ever joined), only one they can leave by cancelling the invitation. */
export const PENDING_INVITE_LABEL = "ממתין להצטרפות";

/** Text representation used for free-text search and sort. Mirrors
 *  `documentColumnValue` / `contactColumnValue` shape. */
export function userColumnValue(
  m: TeamMember,
  key: UserColKey,
  formatDate: (iso: string | null) => string,
): string {
  switch (key) {
    case "fullName":
      return m.fullName;
    case "email":
      return m.email;
    case "phone":
      return m.phone;
    case "roleName":
      return m.roleName;
    case "permissions":
      // Comma-joined list of modules the role grants access to — keeps
      // free-text search useful (typing "אנשי קשר" matches anyone with
      // that module enabled).
      return ""; // populated at runtime in the view (needs role lookup)
    case "lastLoginAt":
      return formatDate(m.lastLoginAt);
    case "status":
      return m.invitationPending
        ? PENDING_INVITE_LABEL
        : TEAM_STATUS_LABEL[m.status];
    case "emailVerified":
      // Key kept as "emailVerified" for column-ordering / hide-state
      // backward compat (UsersView state is persisted by key); the
      // semantic and label have moved to "invitation accepted".
      return m.invitationAccepted ? "התקבלה" : "ממתינה";
    case "createdAt":
      return formatDate(m.createdAt);
    case "removedAt":
      return formatDate(m.removedAt);
  }
}

export function userMatchesTextSearch(m: TeamMember, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [m.fullName, m.email, m.phone, m.roleName]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

/** Returns the modules the role grants any level of access to, suitable for
 *  the chip preview in the user-edit dialog. Pure / client-safe. */
export function summarizeRoleAccess(
  role: TeamRole | null | undefined,
): { module: PermissionModuleKey; level: ModulePermission }[] {
  if (!role) return [];
  return (
    Object.entries(role.modulePermissions) as [
      PermissionModuleKey,
      ModulePermission,
    ][]
  )
    .filter(([, lvl]) => lvl !== "none")
    .map(([module, level]) => ({ module, level }));
}

/** "Last login" → user-facing relative label. */
export function formatLastLogin(iso: string | null): string {
  if (!iso) return "טרם נכנס";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "טרם נכנס";
  const diffMs = Date.now() - then;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diffMs < hour) return "לפני זמן קצר";
  if (diffMs < day) {
    const hours = Math.floor(diffMs / hour);
    return `לפני ${hours === 2 ? "שעתיים" : `${hours} שעות`}`;
  }
  if (diffMs < 2 * day) return "אתמול";
  if (diffMs < 7 * day) {
    const days = Math.floor(diffMs / day);
    return `לפני ${days} ימים`;
  }
  if (diffMs < 30 * day) {
    const weeks = Math.floor(diffMs / (7 * day));
    return `לפני ${weeks === 1 ? "שבוע" : `${weeks} שבועות`}`;
  }
  const months = Math.floor(diffMs / (30 * day));
  return `לפני ${months === 1 ? "חודש" : `${months} חודשים`}`;
}
