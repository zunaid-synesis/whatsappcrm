"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"

const SELECT =
  "w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"

let stagesCache: Promise<{ id: string; name: string }[]> | null = null
let outcomesCache: Promise<{ key: string; label: string }[]> | null = null

function loadStages() {
  stagesCache ??= fetch("/api/leads/stages")
    .then((r) => (r.ok ? r.json() : { stages: [] }))
    .then((d: { stages?: { id: string; name: string }[] }) => d.stages ?? [])
    .catch(() => [])
  return stagesCache
}
function loadOutcomes() {
  outcomesCache ??= fetch("/api/calls/outcomes")
    .then((r) => (r.ok ? r.json() : { outcomes: [] }))
    .then((d: { outcomes?: { key: string; label: string }[] }) => d.outcomes ?? [])
    .catch(() => [])
  return outcomesCache
}

/** Lead stage picker. `anyLabel` adds an "any stage" choice (trigger filter). */
export function LeadStageSelect({ value, onChange, anyLabel }: { value: string; onChange: (v: string) => void; anyLabel?: string }) {
  const t = useTranslations("Automations.builder.leads")
  const [stages, setStages] = useState<{ id: string; name: string }[] | null>(null)
  useEffect(() => {
    let alive = true
    void loadStages().then((s) => alive && setStages(s))
    return () => {
      alive = false
    }
  }, [])
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{t("stageLabel")}</label>
      <select className={SELECT} value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("stageLabel")}>
        <option value="">{anyLabel ?? t("pickStage")}</option>
        {(stages ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Call outcome filter for the call_outcome trigger. */
export function OutcomeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations("Automations.builder.leads")
  const [outcomes, setOutcomes] = useState<{ key: string; label: string }[] | null>(null)
  useEffect(() => {
    let alive = true
    void loadOutcomes().then((o) => alive && setOutcomes(o))
    return () => {
      alive = false
    }
  }, [])
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{t("outcomeLabel")}</label>
      <select className={SELECT} value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("outcomeLabel")}>
        <option value="">{t("anyOutcome")}</option>
        {(outcomes ?? []).map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}
