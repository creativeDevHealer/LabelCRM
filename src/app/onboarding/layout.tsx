import { OnboardingStepBeacon } from "@/components/onboarding/OnboardingStepBeacon";

/**
 * Wraps every onboarding page only to record which pages people reach (the
 * console's drop-off-by-page view). Adds no markup: each page keeps its own
 * shell.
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
