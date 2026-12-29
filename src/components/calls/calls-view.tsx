'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PhoneCall } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { fetchMembers, type Member } from '@/components/leads/shared';
import { useAuth } from '@/hooks/use-auth';
import { usePermissions } from '@/hooks/use-permissions';
import { useCan } from '@/hooks/use-can';
import { cn } from '@/lib/utils';
import { ActivityTiles } from './activity-tiles';
import { CallLog } from './call-log';
import { Dialer } from './dialer';
import { MyScores } from './my-scores';

type Tab = 'activity' | 'log' | 'dialer' | 'qa' | 'scores';

/** CC6 + CC7: the Calls menu. */
export function CallsView() {
  const t = useTranslations('CallsPage');
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const me = user?.id ?? null;
  const { can, loaded } = usePermissions();
  const canCall = useCan('send-messages');
  const qa = can('calls.qa');
  const tabs: Tab[] = ['activity', 'log', ...(canCall ? (['dialer'] as Tab[]) : []), ...(qa ? (['qa'] as Tab[]) : []), 'scores'];
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && tabs.includes(asked) ? asked : 'activity';
  const [members, setMembers] = useState<Member[]>([]);
  const [agent, setAgent] = useState<string | undefined>(undefined);

  useEffect(() => {
    fetchMembers().then(setMembers).catch(() => undefined);
  }, []);

  const go = (next: Tab) => {
    const p = new URLSearchParams(params.toString());
    p.set('tab', next);
    router.replace(`/calls?${p.toString()}`, { scroll: false });
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <PhoneCall className="size-5" /> {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((x) => (
          <button
            key={x}
            role="tab"
            aria-selected={tab === x}
            onClick={() => go(x)}
            className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors', tab === x ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {t(`tab_${x}`)}
          </button>
        ))}
      </div>
      {!loaded && asked === 'qa' ? null : (
        <>
          {tab === 'activity' && (
            <ActivityTiles
              members={members}
              me={me}
              onPickAgent={(id) => {
                setAgent(id);
                go('log');
              }}
            />
          )}
          {tab === 'log' && <CallLog members={members} me={me} preset={{ agent }} />}
          {tab === 'dialer' && <Dialer />}
          {tab === 'qa' && <CallLog members={members} me={me} preset={{ recording: true, reviewed: '0' }} qaMode />}
          {tab === 'scores' && <MyScores />}
        </>
      )}
    </div>
  );
}
