import { describe, expect, it } from 'vitest'
import {
  alertText,
  alignMapping,
  cleanSheetMapping,
  errorText,
  facebookLeadRow,
  parseLeadgenChanges,
  questionLabel,
  sheetRange,
  sheetRowKey,
  spreadsheetIdFrom,
} from './core'

describe('facebook webhook', () => {
  it('picks leadgen changes and ignores the rest', () => {
    const body = {
      object: 'page',
      entry: [
        { id: '111', time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: 9876543210, page_id: '111', form_id: '555', ad_id: '7' } }] },
        { id: '111', messaging: [{ message: { text: 'hi' } }] },
        { id: '111', changes: [{ field: 'feed', value: {} }, { field: 'leadgen', value: { leadgen_id: 'not-a-number' } }] },
      ],
    }
    expect(parseLeadgenChanges(body)).toEqual([{ pageId: '111', leadgenId: '9876543210', formId: '555', adId: '7' }])
    expect(parseLeadgenChanges({ object: 'whatsapp_business_account', entry: [] })).toEqual([])
    expect(parseLeadgenChanges(null)).toEqual([])
  })

  it('turns form answers into a lead', () => {
    const row = facebookLeadRow({
      id: '1',
      campaign_name: 'Winter promo',
      field_data: [
        { name: 'full_name', values: ['Rahim Uddin'] },
        { name: 'phone_number', values: ['+8801712345678'] },
        { name: 'email', values: ['r@x.com'] },
        { name: 'which_plan_are_you_interested_in?', values: ['enterprise_plan'] },
      ],
    })
    expect(row).toEqual({
      name: 'Rahim Uddin',
      phone: '+8801712345678',
      email: 'r@x.com',
      company: null,
      value: null,
      answers: { 'Which plan are you interested in?': 'enterprise plan', Campaign: 'Winter promo' },
    })
    expect(questionLabel('job_title')).toBe('Job title')
  })
})

describe('google sheet', () => {
  it('reads the spreadsheet id from a link', () => {
    expect(spreadsheetIdFrom('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')
    expect(spreadsheetIdFrom('not a link')).toBeNull()
    expect(sheetRange("Bob's leads")).toBe("'Bob''s leads'!A1:ZZ5001")
  })

  it('validates a mapping', () => {
    expect(cleanSheetMapping({ headers: ['Name'], targets: ['name'] })).toBeNull()
    expect(cleanSheetMapping({ headers: ['Name', 'Phone'], targets: ['name', 'bogus'] })).toBeNull()
    expect(cleanSheetMapping({ headers: ['Name', 'Phone'], targets: ['name', 'phone'], idColumn: 9 })).toEqual({ headers: ['Name', 'Phone'], targets: ['name', 'phone'], idColumn: null })
  })

  it('follows columns by header when they move', () => {
    const m = { headers: ['ID', 'Name', 'Phone'], targets: ['skip', 'name', 'phone'] as const, idColumn: 0 }
    expect(alignMapping({ ...m, targets: [...m.targets] }, ['Phone', 'New column', 'name', 'id'])).toEqual({ targets: ['phone', 'skip', 'name', 'skip'], idColumn: 3 })
  })

  it('remembers rows by id, else by phone / email', () => {
    const row = { name: 'A', phone: '+880 1712-345678', email: 'A@X.com', company: null, value: null, answers: {} }
    expect(sheetRowKey('s1', row, 'lead-42')).toBe('s1:id:lead-42')
    const k1 = sheetRowKey('s1', row, null)
    const k2 = sheetRowKey('s1', { ...row, name: 'Edited', phone: '8801712345678', email: 'a@x.com' }, '')
    expect(k1).toBe(k2)
    expect(sheetRowKey('s1', { ...row, phone: null, email: null }, null)).toBeNull()
  })
})

describe('alerts and errors', () => {
  it('summarises a batch', () => {
    expect(alertText([])).toBeNull()
    expect(alertText([{ name: null, phone: '+1555', email: null }, { name: 'B', phone: null, email: null }])).toEqual({ count: 2, first: '+1555' })
  })
  it('never leaks tokens in stored errors', () => {
    expect(errorText(new Error('bad url ?access_token=SECRET123&x=1'))).toBe('bad url ?access_token=…&x=1')
  })
})
