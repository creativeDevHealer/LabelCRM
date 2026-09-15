import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/whatsapp (Spec 8 §21 — navigation used to
 * sit on the previous screen until the server finished). Same frame as
 * WhatsAppView: the 1600px column, the bordered two-pane frame from md up,
 * the conversation list (title, search, filter tabs, filter row, rows) at the
 * RTL start and the thread pane beside it. On a phone the list is full width
 * and the thread pane is hidden, exactly as the real inbox renders before a
 * conversation is opened.
 */
export default function Loading() {
  return (
    <div
      dir="rtl"
      aria-busy="true"
      className="flex h-full min-h-0 flex-col bg-[var(--color-bg-soft)]/40"
    >
      <span role="status" className="sr-only">
        טוען שיחות…
      </span>
      <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col md:p-3 lg:p-4">
        <div className="relative flex min-h-0 flex-1 overflow-hidden bg-white md:rounded-2xl md:border md:border-[var(--color-border-soft)] md:shadow-[0_1px_3px_rgba(15,17,21,0.05)]">
          {/* Conversation list */}
          <aside className="flex min-h-0 w-full flex-col bg-white md:w-[320px] md:shrink-0 md:border-e md:border-[var(--color-border-soft)] lg:w-[340px] xl:w-[380px] 2xl:w-[420px]">
            <div className="flex flex-col gap-2.5 border-b border-[var(--color-border-soft)] px-3 pb-3 pt-3.5 sm:px-4">
              <div className="flex min-h-8 items-center">
                <Skeleton width={96} height={22} />
              </div>
              <Skeleton variant="rect" height={36} className="block" />
              <Skeleton variant="rect" height={33} className="block" />
              <div className="flex items-center justify-between gap-2">
                <Skeleton variant="circle" width={150} height={32} />
                <Skeleton variant="circle" width={92} height={32} />
              </div>
            </div>
            <ul aria-hidden="true" className="min-h-0 flex-1 overflow-hidden">
              {Array.from({ length: 8 }, (_, i) => (
                <li
                  key={i}
                  className="flex items-center gap-2.5 border-b border-[var(--color-border-soft)] py-3 pe-9 ps-3.5"
                >
                  <Skeleton
                    variant="circle"
                    width={36}
                    height={36}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-3">
                      <Skeleton width={`${58 - (i % 3) * 12}%`} height={12} />
                      <span className="flex-1" />
                      <Skeleton width={30} height={9} className="shrink-0" />
                    </span>
                    <span className="mt-2 block">
                      <Skeleton width={`${82 - (i % 4) * 11}%`} height={10} />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </aside>

          {/* Thread pane — the "pick a conversation" placeholder. */}
          <section className="hidden min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-white md:flex">
            <Skeleton variant="circle" width={56} height={56} />
            <Skeleton width={220} height={12} />
          </section>
        </div>
      </div>
    </div>
  );
}
