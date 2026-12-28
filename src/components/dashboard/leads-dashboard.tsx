'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { AlarmClock, Hourglass, Target, UserX } from 'lucide-react'
import { useFormatter, useLocale, useTranslations } from 'next-intl'

import { BarChart } from '@/components/tremor/bar-chart'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getDateLocale } from '@/i18n/date-locale'
import { browserTimeZone, type OverviewRange } from '@/lib/dashboard/overview'
import type { LeadsOverview } from '@/lib/dashboard/leads'
import { STALE_DAYS } from '@/lib/dashboard/leads'
import { fetchMembers, memberName, SELECT, type Member } from '@/components/leads/shared'
import { cn } from '@/lib/utils'
import { EmptyState } from './empty-state'
import { KpiTile, KpiTileSkeleton } from './kpi-tile'
import { Skeleton } from './skeleton'
import { Sparkline } from './sparkline'

type RecentEvent = { id: string; lead_id: string; user_id: string | null; kind: string; created_at: string; lead_name: string | null }
type Data = LeadsOverview & { seesAll: boolean; agent: string | null; recent: RecentEvent[] }

const POLL_MS = 60_000
const AGENT_KEY = 'wacrm.dashboard.leadsAgent'

export function LeadsDashboard({ range }: { range: OverviewRange }) {
  const t = useTranslations('Dashboard.leads')
  const tSources = useTranslations('Leads.sources')
  const format = useFormatter()
  const dateLocale = getDateLocale(useLocale())
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [agent, setAgent] = useState<string>(() => (typeof window === 'undefined' ? '' : localStorage.getItem(AGENT_KEY) ?? ''))
  const req = useRef(0)

  const load = useCallback(() => {
    const id = ++req.current
    const qs = new URLSearchParams({ range: String(range), tz: browserTimeZone() })
    if (agent) qs.set('agent', agent)
    fetch(`/api/dashboard/leads?${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Data) => {
        if (id !== req.current) return
        setData(d)
        setFailed(false)
      })
      .catch(() => id === req.current && setFailed(true))
  }, [range, agent])

  useEffect(() => {
    load()
    const tick = window.setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS)
    return () => window.clearInterval(tick)
  }, [load])

  useEffect(() => {
    fetchMembers().then(setMembers).catch(() => setMembers([]))
  }, [])

  const pickAgent = (v: string) => {
    setAgent(v)
    localStorage.setItem(AGENT_KEY, v)
  }

  const shown = data && data.days === range ? data : null
  const name = (id: string | null) => memberName(members, id) ?? t('teammate')
  const comparison = t(`vs.${range}`)
  const bucketLabel = (iso: string) => {
    const d = new Date(iso)
    if (shown?.unit === 'hour') return format.dateTime(d, { hour: 'numeric' })
    return format.dateTime(d, range <= 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })
  }

  if (failed && !shown) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={load}>
          {t('retry')}
        </Button>
      </div>
    )
  }

  const createdLabel = t('created')
  const wonLabel = t('wonSeries')
  const totalStage = shown ? Math.max(1, ...shown.stages.map((s) => s.count)) : 1
  const totalSources = shown ? Math.max(1, ...shown.sources.map((s) => s.count)) : 1

  return (
    <div className="space-y-4">
      {(shown?.seesAll ?? data?.seesAll) && (
        <div className="flex justify-end">
          <select className={cn(SELECT, 'w-56')} value={agent} onChange={(e) => pickAgent(e.target.value)} aria-label={t('agent')}>
            <option value="">{t('allAgents')}</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || t('teammate')}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Attention */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <AttentionTile icon={UserX} label={t('unassigned')} hint={t('unassignedHint')} value={shown?.attention.unassigned} href="/leads?owner=none" hidden={shown ? !shown.seesAll : false} />
        <AttentionTile icon={AlarmClock} label={t('overdue')} hint={t('overdueHint')} value={shown?.attention.overdue} href="/leads?follow=overdue" tone="critical" />
        <AttentionTile icon={Hourglass} label={t('stale')} hint={t('staleHint', { days: STALE_DAYS })} value={shown?.attention.stale} href="/leads" />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {!shown ? (
          Array.from({ length: 4 }, (_, i) => <KpiTileSkeleton key={i} />)
        ) : (
          <>
            <KpiTile title={t('newLeads')} info={t('newLeadsInfo')} value={format.number(shown.kpis.newLeads.value ?? 0)} change={shown.kpis.newLeads.change} comparisonLabel={comparison} footer={<Sparkline values={shown.kpis.newLeads.spark} />} />
            <KpiTile title={t('won')} info={t('wonInfo')} value={format.number(shown.kpis.won.value ?? 0)} change={shown.kpis.won.change} comparisonLabel={comparison} footer={<Sparkline values={shown.kpis.won.spark} />} />
            <KpiTile
              title={t('winRate')}
              info={t('winRateInfo')}
              value={shown.kpis.winRate.value == null ? '—' : format.number(shown.kpis.winRate.value, { style: 'percent', maximumFractionDigits: 0 })}
              change={shown.kpis.winRate.change}
              comparisonLabel={comparison}
              footer={<Sparkline values={shown.kpis.winRate.spark} />}
            />
            <KpiTile title={t('calls')} info={t('callsInfo')} value={format.number(shown.kpis.calls.value ?? 0)} change={shown.kpis.calls.change} comparisonLabel={comparison} footer={<Sparkline values={shown.kpis.calls.spark} />} />
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {/* Over time */}
        <Card className="h-full">
          <CardHeader>
            <CardTitle>{t('overTime')}</CardTitle>
            <CardDescription>{t('overTimeHint')}</CardDescription>
            {shown && (
              <CardAction className="text-right text-xs text-muted-foreground">
                {t('openNow', { count: shown.open })}
                <br />
                {t('followUpsToday', { count: shown.followUps.today })}
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {!shown ? (
              <Skeleton className="h-[260px] w-full" />
            ) : shown.series.every((p) => !p.created && !p.won) ? (
              <EmptyState icon={Target} title={t('empty')} hint={t('emptyHint')} className="flex-1" />
            ) : (
              <BarChart
                className="min-h-[240px] flex-1"
                data={shown.series.map((p) => ({ label: bucketLabel(p.t), [createdLabel]: p.created, [wonLabel]: p.won }))}
                index="label"
                categories={[createdLabel, wonLabel]}
                colors={['teal', 'violet']}
                yAxisWidth={36}
                legendPosition="right"
                valueFormatter={(v) => format.number(v)}
              />
            )}
          </CardContent>
        </Card>

        {/* By stage */}
        <Card className="h-full">
          <CardHeader>
            <CardTitle>{t('byStage')}</CardTitle>
            <CardDescription>{t('byStageHint')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {!shown
              ? Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)
              : shown.stages.map((s) => (
                  <Link key={s.id} href={`/leads?stage=${s.id}`} className="block rounded-md hover:bg-muted/50">
                    <div className="flex justify-between text-sm">
                      <span className="truncate">{s.name}</span>
                      <span className="tabular-nums text-muted-foreground">{format.number(s.count)}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-muted">
                      <div className="h-2 rounded-full" style={{ width: `${(s.count / totalStage) * 100}%`, background: s.color }} />
                    </div>
                  </Link>
                ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {/* Sources */}
        <Card>
          <CardHeader>
            <CardTitle>{t('bySource')}</CardTitle>
            <CardDescription>{t('bySourceHint')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {!shown ? (
              <Skeleton className="h-24 w-full" />
            ) : !shown.sources.length ? (
              <p className="text-sm text-muted-foreground">{t('noneInPeriod')}</p>
            ) : (
              shown.sources.map((s) => (
                <div key={s.source}>
                  <div className="flex justify-between text-sm">
                    <span>{tSources.has(s.source) ? tSources(s.source) : s.source}</span>
                    <span className="tabular-nums text-muted-foreground">{format.number(s.count)}</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-muted">
                    <div className="h-2 rounded-full bg-primary" style={{ width: `${(s.count / totalSources) * 100}%` }} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Team */}
        <Card>
          <CardHeader>
            <CardTitle>{t('team')}</CardTitle>
            <CardDescription>{t('teamHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            {!shown ? (
              <Skeleton className="h-24 w-full" />
            ) : !shown.team.length ? (
              <p className="text-sm text-muted-foreground">{t('noTeam')}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-left font-medium">{t('agent')}</th>
                    <th className="py-1 text-right font-medium">{t('colOpen')}</th>
                    <th className="py-1 text-right font-medium">{t('colCalls')}</th>
                    <th className="py-1 text-right font-medium">{t('colConnected')}</th>
                    <th className="py-1 text-right font-medium">{t('colWon')}</th>
                    <th className="py-1 text-right font-medium">{t('colOverdue')}</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {shown.team.map((m) => (
                    <tr key={m.user_id} className="border-t border-border">
                      <td className="max-w-32 truncate py-1.5">{name(m.user_id)}</td>
                      <td className="py-1.5 text-right">{m.open}</td>
                      <td className="py-1.5 text-right">{m.calls}</td>
                      <td className="py-1.5 text-right">{m.connected}</td>
                      <td className="py-1.5 text-right">{m.won}</td>
                      <td className={cn('py-1.5 text-right', m.overdue > 0 && 'text-status-critical')}>{m.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        {/* Recent */}
        <Card className="lg:col-span-2 2xl:col-span-1">
          <CardHeader>
            <CardTitle>{t('recent')}</CardTitle>
          </CardHeader>
          <CardContent>
            {!shown ? (
              <Skeleton className="h-24 w-full" />
            ) : !shown.recent.length ? (
              <p className="text-sm text-muted-foreground">{t('noRecent')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {shown.recent.map((e) => (
                  <li key={e.id} className="flex items-baseline justify-between gap-3">
                    <Link href={`/leads?lead=${e.lead_id}`} className="min-w-0 truncate hover:underline">
                      <span className="font-medium">{e.lead_name ?? '—'}</span>{' '}
                      <span className="text-muted-foreground">
                        {t.has(`event.${e.kind}`) ? t(`event.${e.kind}`, { who: e.user_id ? name(e.user_id) : t('system') }) : e.kind}
                      </span>
                    </Link>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDistanceToNow(new Date(e.created_at), { addSuffix: true, locale: dateLocale })}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function AttentionTile({
  icon: Icon,
  label,
  hint,
  value,
  href,
  tone,
  hidden,
}: {
  icon: typeof UserX
  label: string
  hint: string
  value: number | undefined
  href: string
  tone?: 'critical'
  hidden?: boolean
}) {
  if (hidden) return null
  const hot = tone === 'critical' && (value ?? 0) > 0
  return (
    <Link href={href} className="block">
      <Card size="sm" className="flex-row items-center gap-3 px-4 hover:bg-muted/40">
        <Icon className={cn('size-5 shrink-0', hot ? 'text-status-critical' : 'text-muted-foreground')} aria-hidden />
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          {value === undefined ? <Skeleton className="mt-1 h-5 w-10" /> : <p className={cn('text-lg font-semibold tabular-nums', hot && 'text-status-critical')}>{value}</p>}
          <p className="truncate text-[11px] text-muted-foreground">{hint}</p>
        </div>
      </Card>
    </Link>
  )
}
