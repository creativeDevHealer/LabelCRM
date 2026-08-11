/**
 * §36 — the placeholder for features that are planned but deliberately not
 * built ("Do not build functionality yet").
 *
 * Each page still explains WHY it is empty and where the work happens today, so
 * a new team member opening "תמיכה" learns that support lives in Monday rather
 * than assuming the page is broken.
 */
export function ComingSoon({
  title,
  note,
  planned,
}: {
  title: string;
  note?: string;
  /** What the page will eventually do, when that is already decided. */
  planned?: string[];
}) {
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <span className="inline-flex rounded-full bg-[var(--color-primary-bg)] px-3 py-1 text-[12px] font-medium text-[var(--color-primary-accessible)]">
        בקרוב
      </span>
      <h1 className="mt-4 text-[20px] font-semibold">{title}</h1>
      {note && (
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          {note}
        </p>
      )}
      {planned && planned.length > 0 && (
        <ul className="mx-auto mt-5 max-w-sm space-y-1.5 text-start text-[13px] text-[var(--color-fg-muted)]">
          {planned.map((p) => (
            <li key={p} className="flex gap-2">
              <span aria-hidden>·</span>
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
