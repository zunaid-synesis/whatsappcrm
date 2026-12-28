// CC2: who sees which leads and calls. Members with leads.view_all (admins,
// team leads) see every lead; everyone else sees only leads assigned to
// them. Calls follow calls.view_all, plus the calls of leads you can see.
// Migration 096 applies the same rules to the database rows.

import type { Permission } from '@/lib/auth/permissions'

export interface LeadScope {
  /** Sees every lead in the account. */
  all: boolean
  userId: string
}

export interface CallScope {
  all: boolean
  userId: string
}

export function leadScopeOf(ctx: { userId: string; permissions: Permission[] }): LeadScope {
  return { all: ctx.permissions.includes('leads.view_all'), userId: ctx.userId }
}

export function callScopeOf(ctx: { userId: string; permissions: Permission[] }): CallScope {
  return { all: ctx.permissions.includes('calls.view_all'), userId: ctx.userId }
}

/** Narrow a leads query to what this member may see. */
// Loosely typed on purpose: Supabase's builder types are too deep for a generic bound.
export function scopeLeads<Q>(query: Q, scope: LeadScope): Q {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return scope.all ? query : ((query as any).eq('owner_id', scope.userId) as Q)
}

export function canSeeLead(scope: LeadScope, lead: { owner_id: string | null }): boolean {
  return scope.all || lead.owner_id === scope.userId
}

/** Narrow a calls query: everyone's calls, or only my own. */
export function scopeCalls<Q>(query: Q, scope: CallScope): Q {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return scope.all ? query : ((query as any).eq('user_id', scope.userId) as Q)
}
