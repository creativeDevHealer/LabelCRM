"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Spotlight } from "@/components/walkthrough/Spotlight";
import {
  INITIAL_TOUR,
  contextualTourFor,
  type Tour,
} from "@/lib/walkthrough/tours";
import {
  getWalkthroughStateAction,
  markWalkthroughSeenAction,
  setWalkthroughsDisabledAction,
} from "@/app/dashboard/walkthrough-actions";

/**
 * Decides which walkthrough runs — Dev Corrections §17, §19.
 *
 * The two layers, in priority order:
 *
 *   1. The initial tour, once, on first entry to the dashboard (§17 layer 1).
 *   2. A contextual tour, once per screen, on first visit (§17 layer 2).
 *
 * Layer 1 wins while it is unfinished: someone who lands straight on
 * /dashboard/contacts should get the five-step introduction before the
 * contacts note, not both stacked on top of each other.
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

  const [ready, setReady] = React.useState(false);
  const [disabled, setDisabled] = React.useState(true);
  const [seen, setSeen] = React.useState<Set<string>>(new Set());
  const [active, setActive] = React.useState<Tour | null>(null);
  const [stepIndex, setStepIndex] = React.useState(0);
  const [busy, setBusy] = React.useState(false);

  // One fetch per mount. Starts `disabled` so nothing can flash before the
  // answer arrives — a tour that appears and vanishes is worse than one that
  // starts a beat late.
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const state = await getWalkthroughStateAction();
      if (cancelled) return;
      setDisabled(state.disabled);
      setSeen(new Set(state.seen));
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Pick the tour for the current route.
  React.useEffect(() => {
    if (!ready || disabled || active) return;

    // §17 layer 1 — the initial tour, wherever the user first lands.
    if (!seen.has(INITIAL_TOUR.id)) {
      setActive(INITIAL_TOUR);
      setStepIndex(0);
      return;
    }

    // §17 layer 2 — the screen's own explanation, first visit only.
    const contextual = contextualTourFor(pathname);
    if (contextual && !seen.has(contextual.id)) {
      setActive(contextual);
      setStepIndex(0);
    }
  }, [ready, disabled, active, seen, pathname]);

  const finish = React.useCallback(
    async (tour: Tour) => {
      setBusy(true);
      // Optimistic: close first, persist after. A failed write means the tour
      // may reappear on the next load, which is a far smaller problem than
      // leaving the overlay up while a request hangs.
      setActive(null);
      setStepIndex(0);
      setSeen((prev) => new Set(prev).add(tour.id));
      try {
        await markWalkthroughSeenAction(tour.id);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const disableAll = React.useCallback(async () => {
    setBusy(true);
    setDisabled(true);
    setActive(null);
    setStepIndex(0);
    try {
      await setWalkthroughsDisabledAction(true);
    } finally {
      setBusy(false);
    }
  }, []);

  if (!active) return null;

  const total = active.steps.length;
  const step = active.steps[stepIndex];
  if (!step) return null;

  return (
    <Spotlight
      step={step}
      index={stepIndex}
      total={total}
      busy={busy}
      onNext={() => {
        if (stepIndex + 1 >= total) void finish(active);
        else setStepIndex(stepIndex + 1);
      }}
      onBack={() => setStepIndex(Math.max(0, stepIndex - 1))}
      // §18 — דלג ends THIS tour and marks it seen. It is a way past the
      // tutorial, not a way to be asked again on the next page load; §19's
      // opt-out is the control for "never again".
      onSkip={() => void finish(active)}
      onDisable={() => void disableAll()}
    />
  );
}
