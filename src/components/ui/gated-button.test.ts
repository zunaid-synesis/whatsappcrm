import { describe, expect, it } from 'vitest'
import { splitPlacement } from './gated-button'

describe('gated button placement', () => {
  it('puts row placement on the wrapper so Send lands on the right', () => {
    expect(splitPlacement('order-1 h-9 w-9 shrink-0 bg-primary p-0 sm:order-3')).toEqual({ wrapper: 'order-1 shrink-0 sm:order-3', button: 'h-9 w-9 shrink-0 bg-primary p-0' })
    expect(splitPlacement('h-9 ml-auto')).toEqual({ wrapper: 'ml-auto', button: 'h-9' })
    expect(splitPlacement('mx-2 flex-1 hover:bg-primary/90')).toEqual({ wrapper: 'flex-1', button: 'mx-2 hover:bg-primary/90' })
    expect(splitPlacement(undefined)).toEqual({ wrapper: '', button: '' })
  })
})
