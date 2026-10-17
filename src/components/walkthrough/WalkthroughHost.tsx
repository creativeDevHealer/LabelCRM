"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { XIcon } from "@/components/icons";
import { Spotlight } from "@/components/walkthrough/Spotlight";
import { WelcomeDialog } from "@/components/walkthrough/WelcomeDialog";
import { useIsBelowLg } from "@/components/walkthrough/hooks";
import {
  INITIAL_TOUR,
  TOUR_BUTTONS,
  contextualTourFor,
  primaryLabel,
  type Tour,
} from "@/lib/walkthrough/tours";
import {
  WELCOME_KEY,
  isWelcomePreview,
  shouldAutoShowWelcome,
} from "@/lib/walkthrough/welcome";
import { addLocalSeen, readLocalSeen } from "@/lib/walkthrough/local-seen";
import {
  ONBOARDING_BLOCKER_ATTR,
  requestMobileNav,
  setOnboardingOverlay,
} from "@/lib/walkthrough/events";
import {
  getWalkthroughStateAction,
  markWalkthroughSeenAction,
  setWalkthroughsDisabledAction,
} from "@/app/dashboard/walkthrough-actions";

/** Spec 8 §2 — unset until the video exists, which keeps the welcome popup
 *  off. A literal `process.env.NEXT_PUBLIC_…` read so Next inlines it. */
const WELCOME_VIDEO_URL =
  process.env.NEXT_PUBLIC_WELCOME_VIDEO_URL?.trim() || null;

const BLOCKER = `[${ONBOARDING_BLOCKER_ATTR}]`;

/**
 * Decides which onboarding runs — Dev Corrections §17, §19; Spec 8 §1, §2.
 *
 * In priority order:
 *
 *   0. The welcome popup, once, on the first login after registration
 *      (Spec 8 §2) — before anything else.
 *   1. The initial tour, once, on first entry to the dashboard (§17 layer 1).
 *   2. A contextual tour, once per screen, on first visit (§17 layer 2).
 *
 * Layer 1 wins while it is unfinished: someone who lands straight on
 * /dashboard/contacts should get the five-step introduction before the
 * contacts note, not both stacked on top of each other. Nothing opens over
 * the post-checkout celebration either; everything waits for it to close.
 *
 * Server state is fetched once per mount and then kept locally. The seen-set
 * is mirrored into React state as soon as a tour ends, so navigating to a
 * second screen in the same session does not re-show a tour whose write is
 * still in flight.
 *
 * Mounted in the dashboard layout, so every dashboard route is covered without
 * each page opting in.
 */
export function WalkthroughHost() {
  const pathname = usePathname() ?? "";
  const isMobile = useIsBelowLg();

  const [ready, setReady] = React.useState(false);
  const [disabled, setDisabled] = React.useState(true);
  const [seen, setSeen] = React.useState<Set<string>>(new Set());
  const [active, setActive] = React.useState<Tour | null>(null);
  const [stepIndex, setStepIndex] = React.useState(0);
  // Spec 8 §1.2 — the tour is parked as the "המשך הדרכה" chip.
  const [collapsed, setCollapsed] = React.useState(false);
  const [blocked, setBlocked] = React.useState(false);
  const [welcomeClosed, setWelcomeClosed] = React.useState(false);
  // Spec 8 §2 — QA preview, `/dashboard?welcome=1`. Read once; the host is
  // rendered as null until `ready`, so the server/client difference in this
  // initial value never reaches the markup.
  const [preview] = React.useState(
    () =>
      typeof window !== "undefined" && isWelcomePreview(window.location.search),
  );
  // Synchronous guard: the chip can be requested twice for one tap (the
  // opened-UI watcher and the route change both see it).
  const collapsedRef = React.useRef(false);
  // Keys this browser's mirror of the seen-set (lib/walkthrough/local-seen).
  const userIdRef = React.useRef<string | null>(null);

  // One fetch per mount. Starts `disabled` so nothing can flash before the
  // answer arrives — a tour that appears and vanishes is worse than one that
  // starts a beat late.
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const state = await getWalkthroughStateAction();
      if (cancelled) return;
      setDisabled(state.disabled);
      userIdRef.current = state.userId;
      // Union with what this browser saw closed, so a "seen" write that never
      // reached the server cannot restart the tour on the next page.
      setSeen(new Set([...state.seen, ...readLocalSeen(state.userId)]));
      // Checked in the same render that flips `ready`, so nothing opens for a
      // frame on top of the checkout celebration.
      setBlocked(document.querySelector(BLOCKER) !== null);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Wait out a blocking dialog. Observes the DOM only while one is open.
  React.useEffect(() => {
    if (!blocked) return;
    const release = () => {
      if (!document.querySelector(BLOCKER)) setBlocked(false);
    };
    const mo = new MutationObserver(release);
    mo.observe(document.body, { childList: true, subtree: true });
    release();
    return () => mo.disconnect();
  }, [blocked]);

  const welcomeDue =
    !welcomeClosed &&
    (preview ||
      shouldAutoShowWelcome({ videoUrl: WELCOME_VIDEO_URL, disabled, seen }));
  const showWelcome = ready && !blocked && welcomeDue;

  const start = React.useCallback((tour: Tour) => {
    collapsedRef.current = false;
    setActive(tour);
    setStepIndex(0);
    setCollapsed(false);
  }, []);

  // Pick the tour for the current route.
  React.useEffect(() => {
    if (!ready || disabled || active || blocked || welcomeDue) return;

    // §17 layer 1 — the initial tour, wherever the user first lands.
    if (!seen.has(INITIAL_TOUR.id)) {
      start(INITIAL_TOUR);
      return;
    }

    // §17 layer 2 — the screen's own explanation, first visit only.
    const contextual = contextualTourFor(pathname);
    if (contextual && !seen.has(contextual.id)) start(contextual);
  }, [ready, disabled, active, blocked, welcomeDue, seen, pathname, start]);

  const finish = React.useCallback((tour: Tour) => {
    // Optimistic: close first, persist after. A failed write means the tour
    // may reappear on the next load, which is a far smaller problem than
    // leaving the overlay up while a request hangs.
    setActive(null);
    setStepIndex(0);
    setCollapsed(false);
    setSeen((prev) => new Set(prev).add(tour.id));
    addLocalSeen(userIdRef.current, tour.id);
    void markWalkthroughSeenAction(tour.id);
  }, []);

  // Spec 8 §1.2 — the user tapped the highlighted element and it opened
  // something. Park the tour on the chip, pointed at the NEXT step; on the
  // last step there is nothing left to resume, so it simply ends.
  const collapse = React.useCallback(
    (tour: Tour, index: number) => {
      if (collapsedRef.current) return;
      collapsedRef.current = true;
      if (index + 1 >= tour.steps.length) {
        finish(tour);
        return;
      }
      setStepIndex(index + 1);
      setCollapsed(true);
    },
    [finish],
  );

  // A route change mid-tour can only come from the user acting through the
  // highlight (or the browser's back button): same treatment.
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (active) collapse(active, stepIndex);
  }, [pathname, active, stepIndex, collapse]);

  // Spec 8 §1.4 — below lg the sidebar anchors live in the closed mobile
  // drawer. Open it for the nav steps, close it when they end — only ever a
  // drawer this host opened.
  const navStep =
    active !== null &&
    !collapsed &&
    active.steps[stepIndex]?.surface === "nav";
  const drawerByTour = React.useRef(false);
  React.useEffect(() => {
    const want = isMobile && navStep;
    if (want === drawerByTour.current) return;
    drawerByTour.current = want;
    requestMobileNav(want);
  }, [isMobile, navStep]);
  React.useEffect(
    () => () => {
      if (drawerByTour.current) requestMobileNav(false);
    },
    [],
  );

  // Spec 8 §2 — cross-component contract: other first-use hints (the
  // assistant widget's tooltip) stay away while onboarding is on screen.
  const overlayOpen = showWelcome || active !== null;
  React.useEffect(() => {
    if (!overlayOpen) return;
    setOnboardingOverlay(true);
    return () => setOnboardingOverlay(false);
  }, [overlayOpen]);

  // §19 / Spec 8 §1.5 — not optimistic: the tour stays up until the opt-out
  // is actually saved, and a failure is shown in the confirmation instead of
  // silently letting the tours come back on the next load.
  const disableAll = React.useCallback(async (): Promise<boolean> => {
    const res = await setWalkthroughsDisabledAction(true);
    if (res.error) return false;
    setDisabled(true);
    setActive(null);
    setStepIndex(0);
    setCollapsed(false);
    return true;
  }, []);

  const closeWelcome = React.useCallback(() => {
    setWelcomeClosed(true);
    if (preview) return; // QA preview persists nothing
    setSeen((prev) => new Set(prev).add(WELCOME_KEY));
    addLocalSeen(userIdRef.current, WELCOME_KEY);
    void markWalkthroughSeenAction(WELCOME_KEY);
  }, [preview]);

  if (showWelcome) {
    return <WelcomeDialog videoUrl={WELCOME_VIDEO_URL} onClose={closeWelcome} />;
  }

  if (!active) return null;

  if (collapsed) {
    return (
      <ResumeChip
        onResume={() => {
          collapsedRef.current = false;
          setCollapsed(false);
        }}
        // §18 — dismissing the chip is דלג: this tour is done.
        onDismiss={() => finish(active)}
      />
    );
  }

  const total = active.steps.length;
  const step = active.steps[stepIndex];
  if (!step) return null;

  return (
    <Spotlight
      key={active.id}
      step={step}
      index={stepIndex}
      total={total}
      primaryLabel={primaryLabel(active, stepIndex)}
      onNext={() => {
        if (stepIndex + 1 >= total) finish(active);
        else setStepIndex(stepIndex + 1);
      }}
      onBack={() => setStepIndex(Math.max(0, stepIndex - 1))}
      // §18 — דלג ends THIS tour and marks it seen. It is a way past the
      // tutorial, not a way to be asked again on the next page load; §19's
      // opt-out is the control for "never again".
      onSkip={() => finish(active)}
      onDisable={disableAll}
      onInteract={() => collapse(active, stepIndex)}
    />
  );
}

/**
 * Spec 8 §1.2 — what a tour shrinks to while the user explores something
 * they opened from the highlight. Bottom-centre, above the safe area: the
 * app's dialogs are centred and the assistant / accessibility buttons own the
 * bottom-left corner, so it covers neither.
 */
function ResumeChip({
  onResume,
  onDismiss,
}: {
  onResume: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      dir="rtl"
      className="pointer-events-none fixed inset-x-0 z-[300] flex justify-center px-4"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
    >
      <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full bg-[var(--color-fg)] p-1 shadow-[0_10px_30px_rgba(15,17,21,0.3)]">
        <button
          type="button"
          onClick={onResume}
          className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-white/10"
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-[var(--color-primary)]"
          />
          {TOUR_BUTTONS.resume}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={TOUR_BUTTONS.dismiss}
          className="grid h-10 w-10 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <XIcon size={16} />
        </button>
      </div>
    </div>
  );
}
