export type UnreadChange =
  | { eventType: "DELETE"; old: { id?: string } }
  | {
      eventType: "INSERT" | "UPDATE";
      new: { id: string; unread_count?: number | null; channel?: string | null };
    };

export function applyUnreadChange(unreadIds: Set<string>, change: UnreadChange): void {
  if (change.eventType === "DELETE") {
    if (change.old.id) unreadIds.delete(change.old.id);
    return;
  }
  if ((change.new.unread_count ?? 0) > 0) unreadIds.add(change.new.id);
  else unreadIds.delete(change.new.id);
}

export type UnreadChannel = "whatsapp" | "messenger";

export interface UnreadCounts {
  total: number;
  whatsapp: number;
  messenger: number;
}

/** Channel of a conversation row (missing → WhatsApp, the column default). */
export function unreadChannelOf(row: { channel?: string | null }): UnreadChannel {
  return row.channel === "messenger" ? "messenger" : "whatsapp";
}

/**
 * Unread conversations by channel. `channels` maps each unread id to its
 * channel; an id with no entry counts as WhatsApp.
 */
export function countUnreadByChannel(
  unreadIds: Set<string>,
  channels: Map<string, UnreadChannel>,
): UnreadCounts {
  let messenger = 0;
  for (const id of unreadIds) if (channels.get(id) === "messenger") messenger++;
  return { total: unreadIds.size, whatsapp: unreadIds.size - messenger, messenger };
}
