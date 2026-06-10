/**
 * "Open item" affordance shown at the end of a row's title cell. The
 * arrow-out-of-box glyph telegraphs "click this row to open the
 * detail drawer" — a lift from Monday.com's `Open item` icon. Used
 * across Contacts / Tasks / Processes / Documents / Calendar so the
 * click-to-open gesture is consistent across modules.
 *
 * Hidden by default; appears only when the parent cell is hovered
 * (gated on a `group` class on the enclosing `<Td>` / button). Sits
 * at the visual left edge of the title cell.
 *
 * Renders as a `<button>` when an `onOpen` handler is provided so the
 * icon itself is a click target (in addition to whatever cell-wide
 * click area the module already wires). Falls back to a `<span>` when
 * no handler is passed — useful if the indicator is already inside
 * another `<button>` (would be invalid nested-button HTML otherwise).
 */
export function OpenItemIndicator({
  className = "",
  onOpen,
}: {
  className?: string;
  onOpen?: () => void;
}) {
  const shared = [
    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] opacity-0 ring-1 ring-[var(--color-border-soft)] transition-opacity group-hover:opacity-100",
    className,
  ].join(" ");
  const icon = (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 21V11M3 21h10M3 21l8-8M14 3h7v7M21 3l-8 8" />
    </svg>
  );
  if (onOpen) {
    return (
      <button
        type="button"
        title="פתח פריט"
        aria-label="פתח פריט"
        onClick={(e) => {
          // Stop the click from also reaching any cell-wide handler
          // wrapped around this element — otherwise the drawer would
          // get an "open" twice in one click.
          e.stopPropagation();
          onOpen();
        }}
        className={[shared, "hover:bg-[var(--color-primary-bg)] hover:text-[var(--color-primary-strong)]"].join(" ")}
      >
        {icon}
      </button>
    );
  }
  return (
    <span aria-hidden="true" title="פתח פריט" className={shared}>
      {icon}
    </span>
  );
}
