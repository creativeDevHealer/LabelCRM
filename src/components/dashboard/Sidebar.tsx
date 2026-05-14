"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import {
  fetchMenuPreferences,
  readCachedMenuPreferences,
  saveMenuPreferences,
  type MenuPreferences,
} from "@/lib/sidebar/menu-prefs";

type NavItem = {
  label: string;
  href: string;
  /** Path to the icon SVG under /public. */
  icon: string;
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
  { label: "פייפליין לידים", href: "/dashboard/pipeline", icon: `${ICON_BASE}/chart.svg` },
  { label: "יומן פגישות", href: "/dashboard/calendar", icon: `${ICON_BASE}/calendar.svg` },
  { label: "ניהול משתמשים", href: "/dashboard/users", icon: `${ICON_BASE}/user-setting.svg` },
];

const FOOTER_GROUP: NavItem[] = [
  { label: "אינטגרציות", href: "/dashboard/integrations", icon: `${ICON_BASE}/plugin.svg` },
  { label: "הגדרות מערכת", href: "/dashboard/settings", icon: `${ICON_BASE}/setting.svg` },
];

export function Sidebar({ userId }: { userId: string }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [editMode, setEditMode] = React.useState(false);

  // Combined editable menu (primary + secondary) — order is mutable; footer
  // group is fixed and never editable.
  const [orderedItems, setOrderedItems] = React.useState<NavItem[]>(() => [
    ...PRIMARY_GROUP,
    ...SECONDARY_GROUP,
  ]);
  const [hiddenItems, setHiddenItems] = React.useState<Set<string>>(
    () => new Set(),
  );
  const dragIndexRef = React.useRef<number | null>(null);
  const [draggingIndex, setDraggingIndex] = React.useState<number | null>(null);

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

  const toggleHidden = (href: string) => {
    setHiddenItems((prev) => {
      const next = new Set(prev);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  };

  const handleDragStart = (index: number) => () => {
    dragIndexRef.current = index;
    setDraggingIndex(index);
  };

  const handleDragOver = (e: React.DragEvent) => {
    // Without preventDefault the drop event never fires.
    e.preventDefault();
  };

  const handleDrop = (index: number) => () => {
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    setDraggingIndex(null);
    if (from === null || from === index) return;
    setOrderedItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(index, 0, moved);
      return next;
    });
  };

  const handleDragEnd = () => {
    // Covers the case where the drop happened outside any valid target —
    // clear the "lifted" state regardless.
    dragIndexRef.current = null;
    setDraggingIndex(null);
  };

  // What actually renders in the nav: in edit mode show all items (so user
  // can toggle their visibility); otherwise filter out hidden ones.
  const visibleItems = editMode
    ? orderedItems
    : orderedItems.filter((item) => !hiddenItems.has(item.href));

  return (
    <aside
      className={[
        "relative flex h-dvh shrink-0 flex-col border-l border-[var(--color-border-soft)] bg-white transition-[width] duration-200 ease-out",
        collapsed ? "w-[72px]" : "w-[288px]",
      ].join(" ")}
    >
      {/* Floating collapse/expand button — straddles the sidebar's outer
          (left, RTL end) border, half-on / half-off. */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-label={collapsed ? "הרחב תפריט" : "כווץ תפריט"}
        className="absolute left-0 top-7 z-30 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full bg-white text-[var(--color-fg)] shadow-[0_2px_8px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)]"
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
        <div className="flex flex-col gap-0.5">
          {visibleItems.map((item, index) => (
            <NavRow
              key={item.href}
              item={item}
              active={isActive(item.href)}
              collapsed={collapsed}
              editMode={editMode && !collapsed}
              hidden={hiddenItems.has(item.href)}
              isDragging={draggingIndex === index}
              onToggleHidden={() => toggleHidden(item.href)}
              onDragStart={handleDragStart(index)}
              onDragOver={handleDragOver}
              onDrop={handleDrop(index)}
              onDragEnd={handleDragEnd}
            />
          ))}
        </div>
      </nav>

      {/* Bottom area: system links + upgrade, pinned */}
      <div className="shrink-0 border-t border-[var(--color-border-soft)] py-4">
        <div className="flex flex-col gap-0.5 px-3">
          {FOOTER_GROUP.map((item) => (
            <NavRow
              key={item.href}
              item={item}
              active={isActive(item.href)}
              collapsed={collapsed}
            />
          ))}
        </div>

        <div className={collapsed ? "mt-4 px-2" : "mt-4 px-3"}>
          {collapsed ? <UpgradePill /> : <UpgradeCard />}
        </div>
      </div>
    </aside>
  );
}

function NavRow({
  item,
  active,
  collapsed,
  editMode = false,
  hidden = false,
  isDragging = false,
  onToggleHidden,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  editMode?: boolean;
  hidden?: boolean;
  isDragging?: boolean;
  onToggleHidden?: () => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: (e: React.DragEvent) => void;
}) {
  // Only allow drag-start when the user pressed down on the drag handle.
  // Without this, mousedown anywhere on the row would initiate a drag.
  const dragArmedRef = React.useRef(false);

  return (
    <Link
      href={item.href}
      className="group relative block"
      draggable={editMode}
      onDragStart={(e) => {
        if (!dragArmedRef.current) {
          e.preventDefault();
          return;
        }
        // Apply the lifted-card styling synchronously to the inner row div
        // so the browser's drag-image snapshot (captured during dragstart)
        // includes the white background + shadow. React state can't reach
        // the DOM fast enough for the snapshot to see it.
        const inner = e.currentTarget.firstElementChild as HTMLElement | null;
        if (inner) {
          inner.style.backgroundColor = "white";
          inner.style.boxShadow = "0 8px 24px rgba(15,17,21,0.12)";
          inner.style.border = "1px solid rgb(231 232 236)";
        }
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", item.href);
        onDragStart?.(e);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOver?.(e);
      }}
      onDrop={onDrop}
      onDragEnd={(e) => {
        // Revert the inline styles applied for the drag-image snapshot.
        const inner = e.currentTarget.firstElementChild as HTMLElement | null;
        if (inner) {
          inner.style.backgroundColor = "";
          inner.style.boxShadow = "";
          inner.style.border = "";
        }
        dragArmedRef.current = false;
        onDragEnd?.(e);
      }}
      // In edit mode the row is for drag/toggle interactions only — block
      // navigation so clicking doesn't try to follow the link.
      onClick={editMode ? (e) => e.preventDefault() : undefined}
    >
      {/* Inner wrapper handles the rounded shape + overflow clip so the
          active indicator bar gets trimmed to the rounded corners in BOTH
          expanded and collapsed states. The tooltip lives outside this
          wrapper so it can extend past the row. */}
      <div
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
          // Faded-placeholder look while this row is being dragged — the
          // browser's auto-captured drag ghost follows the cursor at full
          // opacity, so the source becomes a "this is where it came from"
          // indicator.
          isDragging ? "opacity-40" : "",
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
            the menu icon (per the design). Only this element arms drag. */}
        {editMode && (
          <span
            onMouseDown={() => {
              dragArmedRef.current = true;
            }}
            onMouseUp={() => {
              // If a drag actually started, onDragEnd clears the ref. This
              // covers the click-without-drag case so we don't leave the row
              // armed for a future stray drag.
              dragArmedRef.current = false;
            }}
            className="cursor-grab active:cursor-grabbing"
            aria-hidden="true"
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
          (RTL: physical left = the main-content side, away from screen edge).
          right-full puts the tooltip's right edge at the row's left edge so
          it extends into the main area. A rotated square tail pokes out the
          tooltip's right side, pointing toward the icon. */}
      {collapsed && (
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
    </Link>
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
        <button
          type="button"
          className="h-10 w-full rounded-xl bg-[var(--color-primary)] text-[13px] font-medium text-white shadow-[0px_1px_2px_rgba(55,93,251,0.08),inset_0px_-2px_2px_rgba(0,0,0,0.16)] transition-opacity hover:opacity-90"
        >
          לבדיקת החבילות שלנו
        </button>
      </div>
    </div>
  );
}

function UpgradePill() {
  return (
    <button
      type="button"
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
    </button>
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
