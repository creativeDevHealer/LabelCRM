"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/client";
import type { Notification } from "@/lib/db/notification-types";

/**
 * Spec 14 follow-up — Supabase Realtime subscription on the
 * `notifications` table, scoped to `user_id = self`. Emits
 * INSERT / UPDATE / DELETE events to the supplied handler.
 *
 * Two consumers in the dashboard:
 *   - The bell launcher subscribes ALWAYS while the user is signed
 *     in, so the badge bumps the moment a new notification arrives.
 *   - The full center subscribes ONLY while open, so the list flows
 *     in real-time without needing to close+re-open.
 *
 * The `active` flag controls whether the subscription is connected;
 * passing `false` disconnects (useful for the center, which doesn't
 * need a live channel when it's closed).
 */
export type NotificationStreamEvent =
  | { kind: "insert"; notification: Notification }
  | { kind: "update"; notification: Notification }
  | { kind: "delete"; id: string };

type Row = {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  link_url: string | null;
  read_at: string | null;
  created_at: string;
};

function rowToNotification(r: Row): Notification {
  return {
    id: r.id,
    userId: r.user_id,
    type: r.type,
    title: r.title,
    body: r.body,
    linkUrl: r.link_url,
    readAt: r.read_at,
    createdAt: r.created_at,
  };
}

export function useNotificationStream(
  active: boolean,
  onEvent: (evt: NotificationStreamEvent) => void,
) {
  // Latest handler ref so we don't re-subscribe every time the
  // parent re-renders with a new closure.
  const handlerRef = React.useRef(onEvent);
  React.useEffect(() => {
    handlerRef.current = onEvent;
  }, [onEvent]);

  // Each hook instance gets a UNIQUE channel name. Supabase's
  // client-side channel registry is keyed by name and returns the
  // EXISTING channel if you call `channel(name)` with one that's
  // already subscribed — then calling `.on(...)` on it throws
  // "cannot add postgres_changes callbacks ... after subscribe()".
  //
  // The bell launcher and the open NotificationCenter both call this
  // hook simultaneously, so a static name caused the collision. We
  // mint a random suffix per hook instance via `useId()` so each
  // subscriber owns its own channel.
  const instanceId = React.useId();

  React.useEffect(() => {
    if (!active) return;
    const supabase = createClient();

    let cancelled = false;
    let channelRef: ReturnType<typeof supabase.channel> | null = null;

    (async () => {
      // Look up the current user so we can filter the channel down to
      // OUR rows only. RLS would also reject anything else, but the
      // server-side filter cuts the wire traffic dramatically — we
      // don't want to receive every workspace's notification events.
      const { data: claims } = await supabase.auth.getClaims();
      const userId = claims?.claims?.sub;
      if (!userId || cancelled) return;

      // Channel name includes the hook instance id so two consumers
      // (e.g. bell + open center) get distinct channels.
      const channel = supabase
        .channel(`notifications:user:${userId}:${instanceId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            handlerRef.current({
              kind: "insert",
              notification: rowToNotification(payload.new as Row),
            });
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            handlerRef.current({
              kind: "update",
              notification: rowToNotification(payload.new as Row),
            });
          },
        )
        .on(
          "postgres_changes",
          {
            event: "DELETE",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            const oldRow = payload.old as { id?: string } | null;
            if (oldRow?.id) {
              handlerRef.current({ kind: "delete", id: oldRow.id });
            }
          },
        )
        .subscribe();

      channelRef = channel;
    })();

    return () => {
      cancelled = true;
      if (channelRef) {
        // `supabase.removeChannel` is safer than calling unsubscribe
        // directly — it also clears the channel from the client's
        // internal map so a stale handle can't keep firing handlers
        // after the component has unmounted.
        void supabase.removeChannel(channelRef);
      }
    };
  }, [active, instanceId]);
}
