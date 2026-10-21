import { OnboardingStepBeacon } from "@/components/onboarding/OnboardingStepBeacon";

/**
 * Wraps every onboarding page only to record which pages people reach (the
 * console's journey table). Adds no markup: each page keeps its own shell.
 *
 * The "already have an account?" link used to be pinned to the top corner
 * here; the client moved it into each question page's footer, opposite
 * "הבא" (follow-up to Dev Corrections 13, 2026-10-22) — see
 * OnboardingLoginLink.
 */
export default function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <OnboardingStepBeacon />
    </>
  );
}
