import * as React from "react";
import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/broadcast (Spec 8 §21). Mirrors
 * BroadcastView's frame — page header, divider, the centred 860px column —
 * and inside it the same wizard-card placeholder the view itself shows while
 * its client-side data loads, so the route skeleton hands over to the view's
 * own skeleton without anything moving.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col" dir="rtl" aria-busy="true">
      <span role="status" className="sr-only">
        טוען תפוצות…
      </span>
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-6 pt-8 sm:gap-4 sm:px-8">
        <div className="text-right">
          <Skeleton width={120} height={30} className="mb-2" />
          <div>
            <Skeleton width={320} height={12} className="max-w-full" />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      <div className="min-h-0 flex-1 overflow-hidden px-4 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white">
            {/* Stepper */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
              {Array.from({ length: 4 }).map((_, i) => (
                <React.Fragment key={i}>
                  {i > 0 && (
                    <span className="h-px w-6 bg-[var(--color-border-soft)]" />
                  )}
                  <div className="flex items-center gap-2">
                    <Skeleton variant="circle" width={28} height={28} />
                    <Skeleton width={54} height={12} className="hidden sm:inline-block" />
                  </div>
                </React.Fragment>
              ))}
            </div>

            {/* Body — question line + two channel cards */}
            <div className="px-4 py-6 sm:px-6">
              <div className="mb-6 flex justify-start">
                <Skeleton width={200} height={14} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {Array.from({ length: 2 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-2xl border border-[var(--color-border-soft)] p-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <Skeleton variant="rect" width={72} height={22} />
                      <Skeleton width={100} height={16} />
                    </div>
                    <div className="mt-4 flex justify-start">
                      <Skeleton width="85%" height={12} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer — continue button */}
            <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-4 sm:px-6">
              <span aria-hidden="true" />
              <Skeleton variant="rect" width={96} height={40} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
