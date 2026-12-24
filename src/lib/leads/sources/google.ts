import { providerCreds } from '@/lib/calendar/sync/providers'
import { cellText } from '../import'
import { sheetRange } from './core'

/**
 * Google Sheets (read-only) for lead sync. Uses the same Google Cloud
 * OAuth app as calendar sync (GOOGLE_CALENDAR_CLIENT_ID / _SECRET); the
 * workspace connects one Google account for its sheets.
 */

export const SHEETS_SCOPE = 'openid email https://www.googleapis.com/auth/spreadsheets.readonly'

export function sheetsAuthorizeUrl(state: string, redirectUri: string): string {
  const creds = providerCreds('google')
  if (!creds) throw new Error('Not configured')
  const q = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SHEETS_SCOPE,
    state,
    access_type: 'offline',
    prompt: 'consent',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`
}

export class SheetsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'SheetsError'
  }
}

async function sheets<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  })
  const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
  if (!res.ok) {
    const msg =
      res.status === 404
        ? 'Spreadsheet not found'
        : res.status === 403
          ? 'The connected Google account cannot open this spreadsheet'
          : data?.error?.message || `Google Sheets request failed (HTTP ${res.status})`
    throw new SheetsError(msg, res.status)
  }
  return data as T
}

export async function getSpreadsheet(id: string, token: string): Promise<{ title: string; tabs: string[] }> {
  const d = await sheets<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
    `${encodeURIComponent(id)}?fields=properties.title,sheets.properties.title`,
    token,
  )
  return {
    title: d.properties?.title || 'Spreadsheet',
    tabs: (d.sheets ?? []).map((s) => s.properties?.title ?? '').filter(Boolean),
  }
}

/** All rows of a tab as text (first row = headers). */
export async function readTab(id: string, tab: string, token: string, maxRows = 5001): Promise<string[][]> {
  const d = await sheets<{ values?: unknown[][] }>(
    `${encodeURIComponent(id)}/values/${encodeURIComponent(sheetRange(tab, maxRows))}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    token,
  )
  return (d.values ?? []).map((r) => r.map(cellText))
}

/** OAuth `state` cookie for the Sheets connection. */
export const SHEETS_COOKIE = 'lead_oauth'
export const SHEETS_COOKIE_PATH = '/api/leads/sources/google'
