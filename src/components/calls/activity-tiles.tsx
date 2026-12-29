'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { SELECT, api, memberName, type Member } from '@/components/leads/shared';
import { formatSeconds, type AgentTiles, type Tile, type TileValues } from '@/lib/calls/activity';
import { cn } from '@/lib/utils';

interface Data {
  days: number;
  tiles: Tile[];
  all: boolean;
  agents: AgentTiles[];
  team: TileValues;
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const show = (k: Tile, v: number) => (k === 'talk_time' || k === 'avg_call' ? formatSeconds(v) : k === 'connect_rate' ? `${v}%` : String(v));

/** CC6: the tiles admins chose, for the team (or just me) and per agent. */
export function ActivityTiles({ members, me, onPickAgent }: { members: Member[]; me: string | null; onPickAgent: (id: string) => void }) {
  const t = useTranslations('CallsPage');
  const tl = useTranslations('Leads');
  const [days, setDays] = useState(1);
  const [loaded, setLoaded] = useState<Data | null>(null);
  const data = loaded && loaded.days === days ? loaded : null;

  useEffect(() => {
    api<Data>(`/api/calls/activity?days=${days}&tz=${encodeURIComponent(tz())}`, { cache: 'no-store' })
      .then(setLoaded)
      .catch((err: Error) => toast.error(err.message));
  }, [days]);

  const who = (id: string | null) => (id ? (id === me ? tl('you') : memberName(members, id) ?? tl('teammate')) : t('noAgent'));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{data?.all ? t('teamActivity') : t('myActivity')}</h2>
        <select aria-label={t('period')} className={SELECT} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={1}>{t('today')}</option>
          <option value={7}>{t('last7')}</option>
          <option value={30}>{t('last30')}</option>
        </select>
      </div>
      {!data ? (
        <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {data.tiles.map((k) => (
              <div key={k} className="rounded-xl border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">{t(`tile.${k}`)}</p>
                <p className={cn('mt-1 text-2xl font-semibold tabular-nums', k === 'follow_ups_due' && data.team[k] > 0 && 'text-red-600 dark:text-red-400')}>{show(k, data.team[k])}</p>
              </div>
            ))}
          </div>
          {data.all && data.agents.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t('agent')}</th>
                    {data.tiles.map((k) => (
                      <th key={k} className="px-3 py-2 text-right font-medium">
                        {t(`tile.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.agents.map((a) => (
                    <tr key={a.user_id ?? 'none'} className="border-t border-border">
                      <td className="px-3 py-2">
                        {a.user_id ? (
                          <button type="button" className="hover:underline" onClick={() => onPickAgent(a.user_id as string)}>
                            {who(a.user_id)}
                          </button>
                        ) : (
                          who(null)
                        )}
                      </td>
                      {data.tiles.map((k) => (
                        <td key={k} className="px-3 py-2 text-right tabular-nums">
                          {show(k, a.values[k])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
