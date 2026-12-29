/**
 * Read your own Postgres / MySQL database for App users. Server-only.
 *
 * Guards: admins write the queries; each runs as one SELECT wrapped in a
 * read-only transaction with a 15 s time limit and a row cap; the host
 * must be a public address (unless DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true,
 * for self-hosted setups where the database sits next to the CRM); the
 * connection address is stored encrypted. Use a database user that can
 * only read the tables you need.
 */

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { bindSince, parseConnectionUrl, type ConnectionParts, type Engine, type SslMode } from './core'

const STATEMENT_MS = 15_000
const CONNECT_MS = 10_000

export class DatabaseSourceError extends Error {}

/** Loopback, private, link-local, cloud metadata and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (v === 6) {
    const s = ip.toLowerCase()
    if (s === '::' || s === '::1') return true
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateAddress(mapped[1])
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s)
  }
  return true
}

/** The host's address, refused when it is not public. The connection then uses this address (no second lookup). */
export async function safeAddress(host: string): Promise<string> {
  const allowPrivate = process.env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS === 'true'
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address)
  if (!addresses.length) throw new DatabaseSourceError(`Can't find the host ${host}.`)
  if (!allowPrivate && addresses.some(isPrivateAddress)) throw new DatabaseSourceError('That host is a private or local address. Use the database\'s public address.')
  return addresses[0]
}

export interface QueryResult {
  rows: Record<string, unknown>[]
  columns: string[]
}

function tlsOptions(mode: SslMode, host: string): false | { rejectUnauthorized: boolean; servername?: string } {
  if (mode === 'off') return false
  return { rejectUnauthorized: mode === 'verify', ...(isIP(host) ? {} : { servername: host }) }
}

function friendly(err: unknown): DatabaseSourceError {
  if (err instanceof DatabaseSourceError) return err
  const m = String((err as { message?: unknown })?.message ?? err).replace(/\s+/g, ' ').slice(0, 300)
  if (/password authentication|access denied/i.test(m)) return new DatabaseSourceError('The database refused the user name or password.')
  if (/timeout|ETIMEDOUT|canceling statement/i.test(m)) return new DatabaseSourceError('The database took too long to answer (15 s limit).')
  if (/ECONNREFUSED/i.test(m)) return new DatabaseSourceError('The database refused the connection (check the host, port and firewall).')
  if (/self[- ]signed|certificate/i.test(m)) return new DatabaseSourceError('The database certificate could not be checked. Try SSL "Required" instead of "Required and verified".')
  return new DatabaseSourceError(`Database error: ${m}`)
}

/** Run one admin-written SELECT with :since bound, read-only, capped at `limit` rows. */
export async function runReadQuery(a: { engine: Engine; url: string; ssl: SslMode }, sql: string, since: Date, limit: number, orderBy?: string | null): Promise<QueryResult> {
  const parts = parseConnectionUrl(a.url, a.engine)
  if ('error' in parts) throw new DatabaseSourceError(parts.error)
  const address = await safeAddress(parts.host)
  const bound = bindSince(sql, a.engine)
  // Oldest first, so a capped batch never skips rows: the next run starts where this one stopped.
  const order = orderBy && /^[a-z_]+$/.test(orderBy) ? ` ORDER BY crm_q.${orderBy} ASC` : ''
  const wrapped = `SELECT * FROM (${bound.sql}) AS crm_q${order} LIMIT ${Math.max(1, Math.min(limit, 5001))}`
  try {
    return a.engine === 'postgres' ? await runPostgres(parts, address, a.ssl, wrapped, since) : await runMysql(parts, address, a.ssl, wrapped, since, bound.count)
  } catch (err) {
    throw friendly(err)
  }
}

async function runPostgres(p: ConnectionParts, address: string, ssl: SslMode, sql: string, since: Date): Promise<QueryResult> {
  const { Client } = await import('pg')
  const client = new Client({
    host: address,
    port: p.port,
    user: p.user,
    password: p.password,
    database: p.database,
    ssl: tlsOptions(ssl, p.host),
    connectionTimeoutMillis: CONNECT_MS,
    statement_timeout: STATEMENT_MS,
    query_timeout: STATEMENT_MS + 5000,
    application_name: 'crm-app-users',
  })
  await client.connect()
  try {
    await client.query('BEGIN TRANSACTION READ ONLY')
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_MS}`)
    const res = await client.query({ text: sql, values: sql.includes('$1') ? [since.toISOString()] : [] })
    await client.query('ROLLBACK').catch(() => {})
    return { rows: res.rows as Record<string, unknown>[], columns: res.fields.map((f) => f.name) }
  } finally {
    await client.end().catch(() => {})
  }
}

async function runMysql(p: ConnectionParts, address: string, ssl: SslMode, sql: string, since: Date, binds: number): Promise<QueryResult> {
  const mysql = await import('mysql2/promise')
  const tls = tlsOptions(ssl, p.host)
  const conn = await mysql.createConnection({
    host: address,
    port: p.port,
    user: p.user,
    password: p.password,
    database: p.database,
    ...(tls ? { ssl: tls } : {}),
    connectTimeout: CONNECT_MS,
    multipleStatements: false,
    timezone: 'Z',
  })
  try {
    // MySQL's own limit; MariaDB uses another name, so ignore it if refused.
    await conn.query(`SET SESSION MAX_EXECUTION_TIME=${STATEMENT_MS}`).catch(() => conn.query(`SET SESSION max_statement_time=${STATEMENT_MS / 1000}`).catch(() => {}))
    await conn.query('START TRANSACTION READ ONLY')
    const value = since.toISOString().slice(0, 19).replace('T', ' ')
    const [rows, fields] = await conn.query({ sql, values: Array.from({ length: binds }, () => value), timeout: STATEMENT_MS + 5000 })
    await conn.query('ROLLBACK').catch(() => {})
    return { rows: rows as Record<string, unknown>[], columns: (fields ?? []).map((f) => f.name) }
  } finally {
    await conn.end().catch(() => {})
  }
}
