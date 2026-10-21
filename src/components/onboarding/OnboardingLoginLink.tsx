import Link from "next/link";

/**
 * "כבר יש לך חשבון? התחברות" — Dev Corrections 13 Task 3, placed per the
 * client's follow-up (2026-10-22): in the step's footer, on the side opposite
 * "הבא" (bottom-right in RTL), on every question page shown before Sign Up.
 * Rendered only for signed-out visitors; someone with a session is past Sign
 * Up already.
 */
export function OnboardingLoginLink() {
  return (
    <p className="text-[13px] leading-snug text-[var(--color-fg-muted)] sm:text-[14px]">
      כבר יש לך חשבון?{" "}
      <Link
        href="/login"
        className="whitespace-nowrap font-semibold text-[var(--color-primary-accessible)] hover:underline"
      >
        התחברות
      </Link>
    </p>
  );
}
