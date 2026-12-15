import { describe, expect, it } from 'vitest'
import { auditExportCsv, auditExportFilename, auditRangeFromSelection, auditSort, defaultAuditRange } from '@/domain/audit-query'

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)

describe('audit range', () => {
  it('defaults to the last 24 hours', () => {
    const range = defaultAuditRange(NOW)
    expect(range.end).toBe(Math.floor(NOW / 1000))
    expect(range.start).toBe(Math.floor((NOW - 24 * 60 * 60 * 1000) / 1000))
  })

  it('turns a picked range into seconds and swaps an inverted pair', () => {
    expect(auditRangeFromSelection(NOW - 3600_000, NOW)).toEqual({ start: NOW / 1000 - 3600, end: NOW / 1000 })
    expect(auditRangeFromSelection(NOW, NOW - 3600_000)).toEqual({ start: NOW / 1000 - 3600, end: NOW / 1000 })
  })

  it('falls back to the default window when no range is picked', () => {
    expect(auditRangeFromSelection(undefined, undefined, NOW)).toEqual(defaultAuditRange(NOW))
  })
})

describe('audit sort', () => {
  it('maps a direction onto the boolean the API asks for', () => {
    expect(auditSort(false)).toEqual({ sortAsc: false })
    expect(auditSort(true)).toEqual({ sortAsc: true })
  })
})

describe('audit export', () => {
  it('prefers the filename the service set', () => {
    expect(auditExportFilename('attachment; filename="audit-20261214.csv"')).toBe('audit-20261214.csv')
    expect(auditExportFilename("attachment; filename*=UTF-8''audit%2020261214.csv")).toBe('audit 20261214.csv')
    expect(auditExportFilename(undefined, new Date(NOW))).toBe('audit-2026-12-14.csv')
  })

  it('turns a JSON answer into CSV instead of [object Object]', async () => {
    const csv = await auditExportCsv({ data: { items: [{ user: 'admin', status: 200 }] }, contentType: 'application/json' })
    expect(csv.split('\r\n')[0]).toBe('user,status')
    expect(csv.split('\r\n')[1]).toBe('admin,200')
  })

  it('quotes a cell that carries a comma or a quote', async () => {
    expect(await auditExportCsv({ data: [{ resource: 'a, b', name: 'say "hi"' }] })).toContain('"a, b"')
    expect(await auditExportCsv({ data: [{ resource: 'a, b', name: 'say "hi"' }] })).toContain('"say ""hi"""')
  })

  it('passes a CSV body through unchanged', async () => {
    expect(await auditExportCsv({ data: 'a,b\r\n1,2', contentType: 'text/csv' })).toBe('a,b\r\n1,2')
  })

  it('reads the Blob the API requests as CSV text', async () => {
    const blob = new Blob(['a,b\r\n1,2'], { type: 'application/octet-stream' })
    await expect(auditExportCsv({ data: blob, contentType: 'application/octet-stream' })).resolves.toBe('a,b\r\n1,2')
  })
})
