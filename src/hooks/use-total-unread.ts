"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAllPages } from "@/lib/supabase/paged-query";
import {
  applyUnreadChange,
  countUnreadByChannel,
  unreadChannelOf,
  type UnreadChange,
  type UnreadChannel,
  type UnreadCounts,
} from "@/lib/inbox/unread-set";

/**
 * Count of conversations with at least one unread inbound message for
 * the current user. Used by the sidebar to surface a green dot on the
 * Inbox nav entry when the user is elsewhere in the app.
 *
 * Lives on its own realtime channel (distinct from the inbox page's
 * "inbox-realtime") so both can coexist without sharing state.
 */
export function useTotalUnread(): number {
  return useUnreadByChannel().total;
}

/** Unread conversation counts, total and per channel (sidebar inbox dots). */
export function useUnreadByChannel(): UnreadCounts {
  const [counts, setCounts] = useState<UnreadCounts>({ total: 0, whatsapp: 0, messenger: 0 });

  const unreadIdsRef = useRef<Set<string>>(new Set());
  const channelsRef = useRef<Map<string, UnreadChannel>>(new Map());

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    // Initial load. RLS scopes this to the signed-in user automatically —
    // no explicit user_id filter needed here.
    (async () => {
      let rows: { id: string; channel?: string | null }[];
      try {
        rows = await fetchAllPages<{ id: string; channel?: string | null }>((from, to) =>
          supabase
            .from("conversations")
            .select("id, channel")
            .gt("unread_count", 0)
            .order("id")
            .range(from, to),
        );
      } catch {
        return;
      }
      if (cancelled) return;
      const unreadIds = unreadIdsRef.current;
      for (const row of rows) {
        unreadIds.add(row.id);
        channelsRef.current.set(row.id, unreadChannelOf(row));
      }
      setCounts(countUnreadByChannel(unreadIds, channelsRef.current));
    })();

    const channel = supabase
      .channel("total-unread-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        (payload) => {
          const unreadIds = unreadIdsRef.current;
          const change = payload as unknown as UnreadChange;
          applyUnreadChange(unreadIds, change);
          if (change.eventType !== "DELETE") {
            channelsRef.current.set(change.new.id, unreadChannelOf(change.new));
          }
          setCounts(countUnreadByChannel(unreadIds, channelsRef.current));
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return counts;
}
