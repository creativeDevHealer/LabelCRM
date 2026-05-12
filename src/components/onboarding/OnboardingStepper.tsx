type Props = {
  total: number;
  current: number;
};

/**
 * Horizontal segmented progress indicator. Renders RTL — step 1 is the
 * rightmost bar (Hebrew reading direction).
 */
export function OnboardingStepper({ total, current }: Props) {
  return (
    <div className="flex gap-3" dir="rtl">
      {Array.from({ length: total }).map((_, i) => {
        const stepNumber = i + 1;
        const isComplete = stepNumber <= current;
        return (
          <div
            key={i}
            className={[
              "h-[6px] flex-1 rounded-full transition-colors",
              isComplete ? "bg-[var(--color-primary)]" : "bg-white",
            ].join(" ")}
          />
        );
      })}
    </div>
  );
}
