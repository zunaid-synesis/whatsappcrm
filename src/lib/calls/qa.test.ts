import { describe, expect, it } from 'vitest'
import { buildReview, cleanCriterionInput, percent, type QaCriterion } from './qa'

const c = (id: string, max: number, enabled = true): QaCriterion => ({ id, label: id.toUpperCase(), description: null, max_points: max, enabled, position: 0 })

describe('buildReview', () => {
  it('scores every enabled criterion and keeps its name', () => {
    const r = buildReview([c('greet', 5), c('close', 3), c('old', 5, false)], { greet: 4, close: 3, old: 5, stranger: 9 }, '  Good call ')
    expect(r).toEqual({ scores: { greet: { label: 'GREET', score: 4, max: 5 }, close: { label: 'CLOSE', score: 3, max: 3 } }, total: 7, max_total: 8, comment: 'Good call' })
  })
  it('needs every criterion, within range', () => {
    expect(buildReview([c('greet', 5)], {}, '')).toHaveProperty('error')
    expect(buildReview([c('greet', 5)], { greet: 6 }, '')).toHaveProperty('error')
    expect(buildReview([c('greet', 5)], { greet: 2.5 }, '')).toHaveProperty('error')
    expect(buildReview([], {}, '')).toHaveProperty('error')
  })
  it('zero is a valid score', () => {
    expect(buildReview([c('greet', 5)], { greet: 0 }, null)).toMatchObject({ total: 0, max_total: 5, comment: null })
  })
})

describe('cleanCriterionInput', () => {
  it('validates', () => {
    expect(cleanCriterionInput({ label: ' Greeting ' })).toEqual({ criterion: { label: 'Greeting', max_points: 5 } })
    expect(cleanCriterionInput({ label: 'x', max_points: 11 })).toHaveProperty('error')
    expect(cleanCriterionInput({ enabled: false }, true)).toEqual({ criterion: { enabled: false } })
  })
})

describe('percent', () => {
  it('rounds and handles an empty scorecard', () => {
    expect(percent({ total: 7, max_total: 8 })).toBe(88)
    expect(percent({ total: 0, max_total: 0 })).toBe(0)
  })
})
