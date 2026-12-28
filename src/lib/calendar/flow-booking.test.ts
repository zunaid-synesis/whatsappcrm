import { describe, expect, it } from 'vitest'
import { pickMeetingType } from './flow-booking'

const types = [
  { slug: 'intro', name: 'Intro', enabled: false },
  { slug: 'demo', name: 'Demo', enabled: true },
  { slug: 'deep', name: 'Deep dive', enabled: true },
]

describe('pickMeetingType', () => {
  it('uses the first enabled type when none is chosen', () => {
    expect(pickMeetingType(types, null)?.slug).toBe('demo')
  })
  it('uses the chosen type only while it is enabled', () => {
    expect(pickMeetingType(types, 'deep')?.slug).toBe('deep')
    expect(pickMeetingType(types, 'intro')).toBeNull()
    expect(pickMeetingType(types, 'gone')).toBeNull()
  })
  it('returns null with no enabled types', () => {
    expect(pickMeetingType([], null)).toBeNull()
  })
})
