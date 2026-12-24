import { metaApiBase } from '@/lib/whatsapp/meta-version'
import type { FacebookLeadData } from './core'

/**
 * Facebook Lead Ads over the Graph API with a Page access token that has
 * the `leads_retrieval` permission. Plain fetch, no SDK.
 */

export class FacebookLeadsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null,
  ) {
    super(message)
    this.name = 'FacebookLeadsError'
  }
}

async function graph<T>(path: string, token: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const res = await fetch(`${metaApiBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  })
  const data = (await res.json().catch(() => null)) as { error?: { message?: string; code?: number } } | null
  if (!res.ok) {
    throw new FacebookLeadsError(data?.error?.message || `Facebook request failed (HTTP ${res.status})`, res.status, data?.error?.code ?? null)
  }
  return data as T
}

export async function getPage(token: string): Promise<{ id: string; name: string | null }> {
  const d = await graph<{ id?: string; name?: string }>('/me?fields=id,name', token)
  if (!d?.id) throw new FacebookLeadsError('This is not a Page access token', 400, null)
  return { id: d.id, name: d.name ?? null }
}

export interface FacebookForm {
  id: string
  name: string
  status: string
  leads_count: number | null
}

/** The Page's lead forms (active and archived), newest first. */
export async function listForms(pageId: string, token: string): Promise<FacebookForm[]> {
  const out: FacebookForm[] = []
  let path: string | null = `/${encodeURIComponent(pageId)}/leadgen_forms?fields=id,name,status,leads_count&limit=100`
  for (let i = 0; path && i < 5; i++) {
    const d: { data?: { id: string; name?: string; status?: string; leads_count?: number }[]; paging?: { next?: string } } = await graph(path, token)
    for (const f of d.data ?? []) out.push({ id: f.id, name: f.name || f.id, status: f.status || 'ACTIVE', leads_count: f.leads_count ?? null })
    path = d.paging?.next ? relativePath(d.paging.next) : null
  }
  return out
}

const LEAD_FIELDS = 'id,created_time,form_id,ad_name,campaign_name,field_data'

export async function getLead(leadgenId: string, token: string): Promise<FacebookLeadData> {
  return graph<FacebookLeadData>(`/${encodeURIComponent(leadgenId)}?fields=${LEAD_FIELDS}`, token)
}

/** A form's leads created after `sinceSec` (unix seconds), oldest pages last. */
export async function listFormLeads(formId: string, token: string, sinceSec: number, max = 500): Promise<FacebookLeadData[]> {
  const filtering = encodeURIComponent(JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(sinceSec) }]))
  const out: FacebookLeadData[] = []
  let path: string | null = `/${encodeURIComponent(formId)}/leads?fields=${LEAD_FIELDS}&filtering=${filtering}&limit=100`
  while (path && out.length < max) {
    const d: { data?: FacebookLeadData[]; paging?: { next?: string } } = await graph(path, token)
    out.push(...(d.data ?? []))
    path = d.paging?.next ? relativePath(d.paging.next) : null
  }
  return out.slice(0, max)
}

/**
 * Subscribe the Page to lead webhooks. When Messenger uses the same Page
 * its fields are kept, since this call sets the full list.
 */
export async function subscribeLeadgen(pageId: string, token: string, keepMessenger: boolean): Promise<void> {
  const fields = keepMessenger ? 'messages,messaging_postbacks,message_deliveries,message_reads,leadgen' : 'leadgen'
  await graph(`/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${fields}`, token, 'POST')
}

/** Paging links are absolute and carry the token; keep only the path. */
function relativePath(next: string): string | null {
  try {
    const u = new URL(next)
    if (u.hostname !== 'graph.facebook.com') return null
    u.searchParams.delete('access_token')
    return u.pathname.replace(/^\/v\d+\.\d+/, '') + u.search
  } catch {
    return null
  }
}
