import { getTranslations } from 'next-intl/server'
import { DEFAULT_STAGES } from './core'

/** Default stage names in the app's language, for seeding. */
export async function defaultStageNames(): Promise<Record<string, string>> {
  try {
    const t = await getTranslations('Leads.defaultStages')
    return Object.fromEntries(DEFAULT_STAGES.map((s) => [s.key, t(s.key)]))
  } catch {
    return { new: 'New', contacted: 'Contacted', interested: 'Interested', qualified: 'Qualified', notInterested: 'Not interested' }
  }
}
