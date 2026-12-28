export interface CalendarMeeting {
  id: string;
  host_user_id: string;
  meeting_type_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  title: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'requested' | 'declined' | 'cancelled' | 'completed' | 'no_show';
  meeting_url: string | null;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  guest_timezone: string | null;
  answers: { company?: string | null; notes?: string | null } | null;
  notes: string | null;
  source: string;
  cancel_reason: string | null;
  accepted_at?: string | null;
  contact: { id: string; name: string | null; phone: string | null; email: string | null; company: string | null } | null;
}

export interface CalendarHost {
  id: string;
  name: string;
}

const HOST_COLORS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626'];

/** A stable color per host, for the team view. */
export function hostColor(hostId: string): string {
  let h = 0;
  for (const ch of hostId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HOST_COLORS[h % HOST_COLORS.length];
}

/**
 * Side-by-side lanes for overlapping meetings in one day column.
 * Returns lane index and lane count per meeting id.
 */
export function layoutLanes(items: { id: string; start: number; end: number }[]): Map<string, { lane: number; lanes: number }> {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = new Map<string, { lane: number; lanes: number }>();
  let group: typeof sorted = [];
  let groupEnd = -Infinity;
  const flush = () => {
    const laneEnds: number[] = [];
    const assigned: [string, number][] = [];
    for (const it of group) {
      let lane = laneEnds.findIndex((end) => end <= it.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(it.end);
      } else laneEnds[lane] = it.end;
      assigned.push([it.id, lane]);
    }
    for (const [id, lane] of assigned) out.set(id, { lane, lanes: laneEnds.length });
    group = [];
  };
  for (const it of sorted) {
    if (group.length && it.start >= groupEnd) {
      flush();
      groupEnd = -Infinity;
    }
    group.push(it);
    groupEnd = Math.max(groupEnd, it.end);
  }
  if (group.length) flush();
  return out;
}
