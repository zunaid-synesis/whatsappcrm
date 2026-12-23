import { describe, expect, it } from 'vitest'
import { interactiveToMessengerChoices } from './send'

describe('interactiveToMessengerChoices', () => {
  it('joins header, body and footer and keeps button ids', () => {
    expect(
      interactiveToMessengerChoices({
        kind: 'buttons',
        header: 'Welcome',
        body: 'How can we help?',
        footer: 'Reply anytime',
        buttons: [
          { id: 'sales', title: 'Sales' },
          { id: 'support', title: 'Support' },
        ],
      }),
    ).toEqual({
      text: 'Welcome\n\nHow can we help?\n\nReply anytime',
      choices: [
        { id: 'sales', title: 'Sales' },
        { id: 'support', title: 'Support' },
      ],
    })
  })

  it('flattens list rows into choices', () => {
    const out = interactiveToMessengerChoices({
      kind: 'list',
      body: 'Pick a plan',
      button_label: 'Plans',
      sections: [
        { title: 'Monthly', rows: [{ id: 'm1', title: 'Basic' }] },
        { title: 'Yearly', rows: [{ id: 'y1', title: 'Pro' }] },
      ],
    })
    expect(out).toEqual({
      text: 'Pick a plan',
      choices: [
        { id: 'm1', title: 'Basic' },
        { id: 'y1', title: 'Pro' },
      ],
    })
  })

  it('writes out rows with descriptions so nothing is lost', () => {
    const out = interactiveToMessengerChoices({
      kind: 'list',
      body: 'Pick a plan',
      button_label: 'Plans',
      sections: [{ rows: [{ id: 'm1', title: 'Basic', description: '$5 a month' }, { id: 'p', title: 'Pro' }] }],
    })
    expect(out.text).toBe('Pick a plan\n\n• Basic — $5 a month\n• Pro')
  })
})
