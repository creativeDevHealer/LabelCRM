type Props = { children?: React.ReactNode };

export function Divider({ children }: Props) {
  if (!children) {
    return <div className="h-px bg-[var(--color-border)]" />;
  }
  return (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1 bg-[var(--color-border)]" />
      <span className="text-[13px] text-[var(--color-fg-muted)]">{children}</span>
      <span className="h-px flex-1 bg-[var(--color-border)]" />
    </div>
  );
}
