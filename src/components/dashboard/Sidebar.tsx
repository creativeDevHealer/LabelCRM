"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import {
  fetchMenuPreferences,
  readCachedMenuPreferences,
  saveMenuPreferences,
  type MenuPreferences,
} from "@/lib/sidebar/menu-prefs";
import { usePermissions } from "@/lib/permissions/PermissionsProvider";
import type { PermissionModule } from "@/lib/permissions/types";
import { buildHelpUrl } from "@/lib/support/help-link";

type NavItem = {
  label: string;
  href: string;
  /** Path to the icon SVG under /public. */
  icon: string;
  /** Opens in a new tab via a plain <a> instead of a Next route. Used by the
   *  support link, which points at an external Monday form. */
  external?: boolean;
};

const ICON_BASE = "/assets/sidebar-icons";

const PRIMARY_GROUP: NavItem[] = [
  { label: "העוזר האישי", href: "/dashboard/assistant", icon: `${ICON_BASE}/ai.svg` },
  { label: "דשבורד נתונים", href: "/dashboard", icon: `${ICON_BASE}/dashboard.svg` },
  { label: "אנשי קשר", href: "/dashboard/contacts", icon: `${ICON_BASE}/contact.svg` },
  { label: "משימות", href: "/dashboard/tasks", icon: `${ICON_BASE}/task.svg` },
  { label: "מסמכים", href: "/dashboard/documents", icon: `${ICON_BASE}/note.svg` },
];

const SECONDARY_GROUP: NavItem[] = [
  { label: "פרויקטים", href: "/dashboard/pipeline", icon: `${ICON_BASE}/chart.svg` },
  { label: "יומן פגישות", href: "/dashboard/calendar", icon: `${ICON_BASE}/calendar.svg` },
  // Dev Corrections §8/§9 — WhatsApp/Email broadcasts. Spec 8 §20: its own
  // paper plane drawn in the sidebar set's terms (20px grid, 1.25 stroke, 15%
  // fill) — the 16px button glyph it used masked visibly heavier than the rest.
  { label: "תפוצות", href: "/dashboard/broadcast", icon: `${ICON_BASE}/broadcast.svg` },
  // Spec 8 / 10.1 — WhatsApp inbox. Live now that WAHA is the backend; the
  // view self-gates to a QR connect panel when no session is linked.
  { label: "וואטסאפ", href: "/dashboard/whatsapp", icon: `${ICON_BASE}/whatsapp.svg` },
];

/**
 * Dev Corrections §20–§24 — anchors for the initial walkthrough.
 *
 * Keyed by href rather than added as a `NavItem` field so the drag-to-reorder
 * and hide machinery, which serialises NavItems into user preferences, is
 * untouched. A hidden or permission-filtered row simply has no anchor in the
 * DOM, and `Spotlight` falls back to a centred card for that step.
 */
const TOUR_ANCHORS: Record<string, string> = {
  "/dashboard/assistant": "nav-assistant",
  "/dashboard": "nav-dashboard",
  "/dashboard/contacts": "nav-contacts",
  "/dashboard/tasks": "nav-tasks",
  "/dashboard/integrations": "nav-integrations",
};

// Nav hrefs backed by a permission module — links to modules the member's
// role sets to 'none' are hidden entirely. Other links stay untouched.
const HREF_MODULE: Record<string, PermissionModule> = {
  "/dashboard": "dashboard",
  "/dashboard/contacts": "contacts",
  "/dashboard/tasks": "tasks",
  "/dashboard/pipeline": "pipeline",
  "/dashboard/documents": "documents",
  "/dashboard/calendar": "calendar",
};

const FOOTER_GROUP: NavItem[] = [
  { label: "אינטגרציות", href: "/dashboard/integrations", icon: `${ICON_BASE}/plugin.svg` },
  // Lee brief §11 — user management sits between integrations and
  // settings (configured less often than integrations, more often than
  // advanced settings). Moving it here also takes it out of the
  // reorderable group; stale saved orders referencing it are ignored.
  { label: "ניהול משתמשים", href: "/dashboard/users", icon: `${ICON_BASE}/user-setting.svg` },
  { label: "הגדרות מערכת", href: "/dashboard/settings", icon: `${ICON_BASE}/setting.svg` },
];

export function Sidebar({
  userId,
  showUpgrade = false,
  helpPhone = "",
  helpEmail = "",
  isSuperAdmin = false,
}: {
  userId: string;
  /** Dev Corrections §16 — upsell only when there's no trial/active plan. */
  showUpgrade?: boolean;
  /** Client request — the support form is pre-filled with the requester's
   *  contact details so the team can identify who wrote in. */
  helpPhone?: string;
  helpEmail?: string;
  /** Whitelisted for the Super Admin console — resolved server-side. Defaults
   *  to false so any caller that forgets to pass it hides the link. */
  isSuperAdmin?: boolean;
}) {
  const pathname = usePathname();
  const perms = usePermissions();
  const [collapsed, setCollapsed] = React.useState(false);
  const [editMode, setEditMode] = React.useState(false);

  // Combined editable menu (primary + secondary) — order is mutable; footer
  // group is fixed and never editable.
  const [orderedItems, setOrderedItems] = React.useState<NavItem[]>(() => [
    ...PRIMARY_GROUP,
    ...SECONDARY_GROUP,
  ]);
  // The projects page is hidden by default to simplify first-run navigation
  // (Dev Corrections §1). Saved preferences override this — a user can
  // re-show it from the sidebar's edit mode like any other item.
  const [hiddenItems, setHiddenItems] = React.useState<Set<string>>(
    () => new Set(["/dashboard/pipeline"]),
  );
  // ID of the row currently being dragged — drives the DragOverlay render.
  const [draggingHref, setDraggingHref] = React.useState<string | null>(null);

  // Pointer must move 6px before drag starts — keeps click-on-handle from
  // immediately triggering a drag.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  // Gate writes on first hydration so we don't immediately overwrite the
  // user's stored prefs with the default state on initial render.
  const [hydrated, setHydrated] = React.useState(false);

  // Apply stored preferences to local state, preserving any new menu items
  // that didn't exist when prefs were last saved (they get appended).
  const applyPrefs = React.useCallback((prefs: MenuPreferences) => {
    const all = [...PRIMARY_GROUP, ...SECONDARY_GROUP];
    const byHref = new Map(all.map((item) => [item.href, item]));
    const ordered: NavItem[] = [];
    for (const href of prefs.order) {
      const item = byHref.get(href);
      if (item) {
        ordered.push(item);
        byHref.delete(href);
      }
    }
    ordered.push(...byHref.values());
    setOrderedItems(ordered);
    setHiddenItems(new Set(prefs.hidden));
  }, []);

  // Two-stage hydrate:
  // 1) Apply localStorage cache immediately — instant, may be stale across
  //    devices.
  // 2) Fetch authoritative prefs from Supabase and apply if they differ —
  //    handles cross-browser / cross-device sync.
  React.useEffect(() => {
    const cached = readCachedMenuPreferences(userId);
    if (cached) applyPrefs(cached);
    setHydrated(true);

    let cancelled = false;
    fetchMenuPreferences(userId).then((remote) => {
      if (cancelled || !remote) return;
      const cachedStr = cached ? JSON.stringify(cached) : "";
      const remoteStr = JSON.stringify(remote);
      if (cachedStr !== remoteStr) applyPrefs(remote);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, applyPrefs]);

  // Persist on every change after hydration. Debounced so a drag-and-drop
  // that triggers multiple state updates doesn't fire a request per frame.
  React.useEffect(() => {
    if (!hydrated) return;
    const handle = window.setTimeout(() => {
      saveMenuPreferences(userId, {
        order: orderedItems.map((item) => item.href),
        hidden: Array.from(hiddenItems),
      });
    }, 400);
    return () => window.clearTimeout(handle);
  }, [hydrated, userId, orderedItems, hiddenItems]);

  const isActive = (href: string) =>
    href === "/dashboard"
      ? pathname === "/dashboard"
      : pathname === href || pathname.startsWith(`${href}/`);

  // "עזרה" is rendered after these by `HelpMenu` (always last, never hidable).
  const footerItems = React.useMemo<NavItem[]>(
    () => [
      // Super Admin spec §3 — the console entry point, shown only to Label
      // staff on the whitelist. It sits first in the fixed footer group rather
      // than in the reorderable menu: it is not a CRM feature, and it must not
      // be hideable or draggable away by the one person who needs it.
      //
      // Visibility is decided server-side (`canSeeSuperAdminLink`). This flag
      // only chooses whether to render a link — /admin re-checks the whitelist
      // and the 2FA session on every request, so a forged prop buys nothing.
      ...(isSuperAdmin
        ? [
            {
              label: "סופר אדמין",
              href: "/admin",
              icon: `${ICON_BASE}/shield.svg`,
            },
          ]
        : []),
      ...FOOTER_GROUP,
    ],
    [isSuperAdmin],
  );

  const toggleHidden = (href: string) => {
    setHiddenItems((prev) => {
      const next = new Set(prev);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingHref(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingHref(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setOrderedItems((items) => {
      const from = items.findIndex((i) => i.href === active.id);
      const to = items.findIndex((i) => i.href === over.id);
      if (from === -1 || to === -1) return items;
      return arrayMove(items, from, to);
    });
  };

  const handleDragCancel = () => {
    setDraggingHref(null);
  };

  const draggingItem = draggingHref
    ? orderedItems.find((i) => i.href === draggingHref) ?? null
    : null;

  // What actually renders in the nav: in edit mode show all items (so user
  // can toggle their visibility); otherwise filter out hidden ones.
  // Modules the member's role can't view at all are always filtered out.
  const visibleItems = (
    editMode
      ? orderedItems
      : orderedItems.filter((item) => !hiddenItems.has(item.href))
  ).filter((item) => {
    const mod = HREF_MODULE[item.href];
    return !mod || perms.isOwner || perms.modules[mod] !== "none";
  });

  return (
    // `translate="no"` opts the sidebar out of browser auto-translation.
    // The nav labels are short, recognisable brand-ish terms ("אנשי קשר",
    // "משימות", …) and translating them tends to be more confusing than
    // helpful — but more importantly, letting Chrome rewrite the SSR HTML
    // here before React hydrates caused a stream of hydration mismatches
    // ("Collapse menu" vs "כווץ תפריט"). Translation still works on the
    // dashboard's main content, which is the data users actually need
    // translated.
    <aside
      translate="no"
      className={[
        "relative flex h-dvh max-w-full shrink-0 flex-col border-l border-[var(--color-border-soft)] bg-white transition-[width] duration-200 ease-out",
        collapsed ? "w-[72px]" : "w-[288px]",
      ].join(" ")}
    >
      {/* Floating collapse/expand button — straddles the sidebar's outer
          (left, RTL end) border, half-on / half-off. */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-label={collapsed ? "הרחב תפריט" : "כווץ תפריט"}
        // `hidden lg:grid` — below lg the sidebar only ever renders inside
        // the mobile drawer (always expanded), where a collapse toggle
        // straddling the panel edge makes no sense.
        className="absolute left-0 top-7 z-30 hidden h-9 w-9 -translate-x-1/2 place-items-center rounded-full bg-white text-[var(--color-fg)] shadow-[0_2px_8px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)] lg:grid"
      >
        <img
          src={
            collapsed
              ? `${ICON_BASE}/open-sidebar.svg`
              : `${ICON_BASE}/close-sidebar.svg`
          }
          alt=""
          width={18}
          height={18}
          className="select-none"
          draggable={false}
        />
      </button>

      {/* Header: full logo when expanded, symbol-only when collapsed. */}
      <div
        className={[
          "flex h-[64px] shrink-0 items-center px-5",
          collapsed ? "justify-center" : "justify-start",
        ].join(" ")}
      >
        {collapsed ? (
          <img
            src="/assets/logo-symbol.svg"
            alt="Label"
            width={32}
            height={32}
            className="select-none"
            draggable={false}
          />
        ) : (
          <img
            src="/assets/logo.svg"
            alt="Label"
            width={120}
            height={30}
            className="select-none"
            draggable={false}
          />
        )}
      </div>

      {/* Scrollable nav area. Only scroll vertically when expanded — when
          collapsed, overflow-y-auto would also clip overflow-x (per spec),
          which would hide the hover tooltips that extend out to the left. */}
      <nav
        className={[
          "flex min-h-0 flex-1 flex-col px-3 pb-4",
          collapsed ? "overflow-visible" : "scrollbar-modern overflow-y-auto",
        ].join(" ")}
      >
        {!collapsed && (
          <div className="mb-3 mt-1 flex items-center justify-between px-2">
            <p className="text-[14px] text-[var(--color-fg-muted)]">
              תפריט ראשי
            </p>
            <button
              type="button"
              onClick={() => setEditMode((m) => !m)}
              aria-label="ערוך תפריט"
              aria-pressed={editMode}
              className={[
                "grid h-[21px] w-[21px] place-items-center rounded-full shadow transition-colors",
                editMode
                  ? "bg-[var(--color-primary-bg)]"
                  : "bg-white/[0.002]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className="block h-[13px] w-[13px] transition-colors"
                style={{
                  backgroundColor: editMode
                    ? "var(--color-primary-strong)"
                    : "var(--color-fg-muted)",
                  WebkitMaskImage: `url(${ICON_BASE}/pen.svg)`,
                  maskImage: `url(${ICON_BASE}/pen.svg)`,
                  WebkitMaskRepeat: "no-repeat",
                  maskRepeat: "no-repeat",
                  WebkitMaskPosition: "center",
                  maskPosition: "center",
                  WebkitMaskSize: "contain",
                  maskSize: "contain",
                }}
              />
            </button>
          </div>
        )}

        {/* Primary + secondary groups — single continuous list, no extra gap. */}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext
            items={visibleItems.map((i) => i.href)}
            strategy={verticalListSortingStrategy}
          >
            <div className="flex flex-col gap-0.5">
              {visibleItems.map((item) => (
                <SortableNavRow
                  key={item.href}
                  item={item}
                  active={isActive(item.href)}
                  collapsed={collapsed}
                  editMode={editMode && !collapsed}
                  hidden={hiddenItems.has(item.href)}
                  onToggleHidden={() => toggleHidden(item.href)}
                />
              ))}
            </div>
          </SortableContext>

          {/* Floating "lifted card" that follows the cursor during drag. */}
          <DragOverlay dropAnimation={{ duration: 200 }}>
            {draggingItem ? (
              <NavRowVisual
                item={draggingItem}
                active={false}
                collapsed={collapsed}
                editMode={editMode && !collapsed}
                hidden={hiddenItems.has(draggingItem.href)}
                lifted
              />
            ) : null}
          </DragOverlay>
        </DndContext>
      </nav>

      {/* Bottom area: system links + upgrade, pinned */}
      <div className="shrink-0 border-t border-[var(--color-border-soft)] py-4">
        <div className="flex flex-col gap-0.5 px-3">
          {footerItems.map((item) => (
            <NavRowVisual
              key={item.href}
              item={item}
              // An external link is never "the current page", so it must not
              // pick up the active highlight from a path prefix match.
              active={!item.external && isActive(item.href)}
              collapsed={collapsed}
            />
          ))}
          <HelpMenu
            collapsed={collapsed}
            supportUrl={buildHelpUrl(helpPhone, helpEmail)}
            active={isActive(LIBRARY_HREF)}
          />
        </div>

        {showUpgrade && (
          <div className={collapsed ? "mt-4 px-2" : "mt-4 px-3"}>
            {collapsed ? <UpgradePill /> : <UpgradeCard />}
          </div>
        )}
      </div>
    </aside>
  );
}

/**
 * Sortable wrapper around NavRowVisual — integrates a row into dnd-kit's
 * SortableContext. Listeners are attached to the drag handle only so the row
 * can still be clicked normally (when not in edit mode).
 */
function SortableNavRow({
  item,
  active,
  collapsed,
  editMode = false,
  hidden = false,
  onToggleHidden,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  editMode?: boolean;
  hidden?: boolean;
  onToggleHidden?: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.href, disabled: !editMode });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <NavRowVisual
      ref={setNodeRef}
      style={style}
      item={item}
      active={active}
      collapsed={collapsed}
      editMode={editMode}
      hidden={hidden}
      onToggleHidden={onToggleHidden}
      // Faded "this is where the item came from" placeholder. The DragOverlay
      // renders the actual lifted card following the cursor.
      placeholder={isDragging}
      dragHandleProps={{ ...attributes, ...listeners }}
    />
  );
}

/**
 * Pure-visual NavRow render — used both inside the list (wrapped by
 * SortableNavRow) and inside the DragOverlay (with `lifted` styling).
 */
type NavRowVisualProps = {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  editMode?: boolean;
  hidden?: boolean;
  /** Source row while a drag is in progress — render as a faded placeholder. */
  placeholder?: boolean;
  /** True only inside DragOverlay — render the floating lifted-card look. */
  lifted?: boolean;
  onToggleHidden?: () => void;
  /** Props from dnd-kit's `useSortable`, spread onto the drag handle. */
  dragHandleProps?: React.HTMLAttributes<HTMLElement>;
  style?: React.CSSProperties;
};

const NavRowVisual = React.forwardRef<HTMLAnchorElement, NavRowVisualProps>(
  function NavRowVisual(
    {
      item,
      active,
      collapsed,
      editMode = false,
      hidden = false,
      placeholder = false,
      lifted = false,
      onToggleHidden,
      dragHandleProps,
      style,
    },
    ref,
  ) {
    // The row's contents are identical whether it links in-app or off-site;
    // only the wrapping element differs, so it is built once and placed into
    // whichever anchor is right. (Selecting between two inline-defined
    // components instead would remount the subtree on every render.)
    const body = (
      <>
        {/* Inner wrapper handles the rounded shape + overflow clip so the
            active indicator bar gets trimmed to the rounded corners. The
            tooltip lives outside this wrapper so it can extend past the row. */}
        <div
          data-tour={TOUR_ANCHORS[item.href]}
          className={[
            "relative flex h-11 items-center gap-3 overflow-hidden rounded-[20px] text-[14px] transition-colors",
            collapsed ? "justify-center px-0" : "justify-start px-3",
            active && !editMode
              ? "bg-[var(--color-primary-bg)] font-medium text-[var(--color-primary-strong)]"
              : "text-[var(--color-fg-muted)] group-hover:bg-[var(--color-bg-soft)] group-hover:text-[var(--color-fg)]",
            // Hidden-in-edit-mode look: dashed border + dimmed text/icon.
            editMode && hidden
              ? "border border-dashed border-[var(--color-border)] opacity-60"
              : "",
            // Faded source while the user drags it elsewhere.
            placeholder ? "opacity-40" : "",
            // Lifted-card look (only inside DragOverlay).
            lifted
              ? "bg-white shadow-[0_8px_24px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)]"
              : "",
          ].join(" ")}
        >
          {/* Active indicator: half-pill at row's right edge (RTL start).
              Hidden during edit mode so the dashed border / drag UI is clean. */}
          {active && !editMode && (
            <img
              src={`${ICON_BASE}/selected-sidebar.svg`}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute right-0 top-1/2 h-6 w-2 -translate-y-1/2 select-none"
            />
          )}

          {/* Drag handle — placed FIRST in DOM so RTL puts it on the right of
              the menu icon. Only this element initiates drag (handle pattern). */}
          {editMode && (
            <span
              {...dragHandleProps}
              className="cursor-grab touch-none active:cursor-grabbing"
              aria-label="גרור לסידור מחדש"
            >
              <DragHandleGlyph />
            </span>
          )}

          <MaskedIcon
            src={item.icon}
            active={active && !editMode}
            collapsed={collapsed}
          />

          {!collapsed && <span className="flex-1 truncate">{item.label}</span>}

          {/* Edit-mode eye toggle — pushed to the LEFT end of the row (RTL end). */}
          {editMode && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleHidden?.();
              }}
              aria-label={hidden ? "הצג פריט" : "הסתר פריט"}
              aria-pressed={hidden}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              {hidden ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
          )}
        </div>

        {/* Tooltip on hover when collapsed — appears to the LEFT of the icon
            (RTL: physical left = the main-content side, away from screen edge). */}
        {collapsed && !lifted && (
          <span
            role="tooltip"
            className="pointer-events-none absolute right-full top-1/2 z-50 mr-3 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[var(--color-fg)] px-3 py-2 text-[13px] font-medium text-white opacity-0 shadow-[0_4px_14px_rgba(0,0,0,0.25)] transition-opacity group-hover:opacity-100"
          >
            {item.label}
            <span
              aria-hidden="true"
              className="absolute right-[-3px] top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 rounded-[1px] bg-[var(--color-fg)]"
            />
          </span>
        )}
      </>
    );

    const shared = {
      style,
      className: "group relative block",
      // In edit mode the row is for drag/toggle interactions only — block
      // navigation so clicking doesn't try to follow the link.
      onClick: editMode
        ? (e: React.MouseEvent) => e.preventDefault()
        : undefined,
    };

    // External items (the support form) use a plain anchor: `Link` is for
    // in-app routes — under typed routes it will not even accept an arbitrary
    // URL — and an off-site form should open in its own tab rather than
    // replacing the CRM the user is working in.
    if (item.external) {
      return (
        <a
          {...shared}
          ref={ref as React.Ref<HTMLAnchorElement>}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {body}
        </a>
      );
    }

    return (
      <Link {...shared} ref={ref} href={item.href}>
        {body}
      </Link>
    );
  },
);

const LIBRARY_HREF = "/dashboard/library";

/**
 * "עזרה" — a small menu rather than a single link (client video-library
 * brief, 2026-10-08): the tutorial "ספריית תוכן" page, and the team's Monday
 * support form with the requester's phone and email already filled in.
 * Opens upward (it is the last row), or beside the icon when collapsed.
 */
function HelpMenu({
  collapsed,
  supportUrl,
  active,
}: {
  collapsed: boolean;
  supportUrl: string;
  active: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const itemCls =
    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-right text-[13.5px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        title={collapsed ? "עזרה" : undefined}
        className="group relative block w-full text-right"
      >
        <div
          className={[
            "relative flex h-11 items-center gap-3 overflow-hidden rounded-[20px] text-[14px] transition-colors",
            collapsed ? "justify-center px-0" : "justify-start px-3",
            active || open
              ? "bg-[var(--color-primary-bg)] font-medium text-[var(--color-primary-strong)]"
              : "text-[var(--color-fg-muted)] group-hover:bg-[var(--color-bg-soft)] group-hover:text-[var(--color-fg)]",
          ].join(" ")}
        >
          <MaskedIcon
            src={`${ICON_BASE}/help.svg`}
            active={active || open}
            collapsed={collapsed}
          />
          {!collapsed && <span className="flex-1 truncate">עזרה</span>}
          {!collapsed && (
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
              className={["shrink-0 transition-transform", open ? "" : "rotate-180"].join(" ")}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          )}
        </div>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          dir="rtl"
          className={[
            "dialog-anim-card absolute z-50 rounded-2xl bg-white p-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]",
            collapsed
              ? "bottom-0 right-full mr-3 w-56"
              : "bottom-full left-0 right-0 mb-2",
          ].join(" ")}
        >
          <Link
            role="menuitem"
            href={LIBRARY_HREF}
            onClick={() => setOpen(false)}
            className={itemCls}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-[var(--color-primary-accessible)]">
              <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
              <path d="m10 9.5 4.5 2.5-4.5 2.5z" fill="currentColor" />
            </svg>
            <span>ספריית תוכן</span>
          </Link>
          <a
            role="menuitem"
            href={supportUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className={itemCls}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-[var(--color-primary-accessible)]">
              <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z" />
            </svg>
            <span>פנייה לתמיכה</span>
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * Renders an SVG via CSS `mask-image` so its color follows `background-color`.
 * The user-provided sidebar SVGs use a fixed gray + low-opacity duotone fill;
 * mask-image preserves the alpha (duotone) while letting us recolor on
 * active/hover states.
 */
function MaskedIcon({
  src,
  active,
}: {
  src: string;
  active: boolean;
  collapsed: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={[
        "block h-5 w-5 shrink-0 transition-colors",
        active
          ? "bg-[var(--color-primary-strong)]"
          : "bg-[var(--color-fg-muted)] group-hover:bg-[var(--color-fg)]",
      ].join(" ")}
      style={{
        WebkitMaskImage: `url(${src})`,
        maskImage: `url(${src})`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "20px 20px",
        maskSize: "20px 20px",
      }}
    />
  );
}

function DragHandleGlyph() {
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center text-[var(--color-fg-muted)]"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <circle cx="9" cy="6" r="1.5" />
        <circle cx="9" cy="12" r="1.5" />
        <circle cx="9" cy="18" r="1.5" />
        <circle cx="15" cy="6" r="1.5" />
        <circle cx="15" cy="12" r="1.5" />
        <circle cx="15" cy="18" r="1.5" />
      </svg>
    </span>
  );
}

function UpgradeCard() {
  return (
    <div className="relative overflow-hidden rounded-2xl">
      {/* Background — designer's lavender-gradient + sparkles SVG. */}
      <img
        src={`${ICON_BASE}/upgradecard-back.svg`}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full select-none"
      />

      {/* Foreground content */}
      <div className="relative flex flex-col items-center gap-3 px-4 py-5">
        <ProBadge />
        <p className="text-center text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
          שדרגו את העסק שלכם במערכת עם יכולות מדהימות
        </p>
        <Link
          href="/dashboard/settings?tab=billing"
          className="grid h-10 w-full place-items-center rounded-xl bg-[var(--color-primary)] text-[13px] font-medium text-white shadow-[0px_1px_2px_rgba(55,93,251,0.08),inset_0px_-2px_2px_rgba(0,0,0,0.16)] transition-opacity hover:opacity-90"
        >
          לבדיקת החבילות שלנו
        </Link>
      </div>
    </div>
  );
}

function UpgradePill() {
  return (
    <Link
      href="/dashboard/settings?tab=billing"
      title="שדרגו ל-PRO"
      className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-[12px] border-[0.765071px] border-[#0D542B] bg-[#EEFFB5] transition-transform hover:scale-[1.02]"
    >
      <img
        src={`${ICON_BASE}/crown.svg`}
        alt=""
        width={16}
        height={14}
        className="select-none"
        draggable={false}
      />
      <div className="flex flex-col items-center text-[11px] font-bold leading-[1.15] text-[#0D542B]">
        <span className="whitespace-nowrap">שדרגו</span>
        <span className="whitespace-nowrap">ל-PRO</span>
      </div>
    </Link>
  );
}

function ProBadge() {
  return (
    <span className="inline-flex items-center gap-2 rounded-[28.3076px] border-[0.765071px] border-[#0D542B] bg-[#EEFFB5] px-3 py-1 text-[13px] font-bold text-[#0D542B]">
      <span>שדרגו ל- PRO</span>
      <img
        src={`${ICON_BASE}/crown.svg`}
        alt=""
        width={11}
        height={10}
        className="select-none"
        draggable={false}
      />
    </span>
  );
}
