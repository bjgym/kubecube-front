import { describe, expect, it } from 'vitest'
import {
  AUDIT_RANGES,
  DEFAULT_AUDIT_RANGE_KEY,
  auditEventTimeMillis,
  auditExportCsv,
  auditExportFilename,
  auditRangeFromSelection,
  auditSort,
  defaultAuditRange,
} from '@/domain/audit-query'

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)

describe('audit range', () => {
  it('opens without a time window so an unfiltered list shows every event', () => {
    expect(defaultAuditRange(NOW)).toEqual({})
    expect(AUDIT_RANGES.find((entry) => entry.key === DEFAULT_AUDIT_RANGE_KEY)?.hours).toBeUndefined()
  })

  it('keeps a picked range in epoch milliseconds and swaps an inverted pair', () => {
    expect(auditRangeFromSelection(NOW - 3600_000, NOW)).toEqual({ start: NOW - 3600_000, end: NOW })
    expect(auditRangeFromSelection(NOW, NOW - 3600_000)).toEqual({ start: NOW - 3600_000, end: NOW })
  })

  it('falls back to no window when no range is picked', () => {
    expect(auditRangeFromSelection(undefined, undefined, NOW)).toEqual(defaultAuditRange(NOW))
  })

  it('normalizes legacy second-based event times to milliseconds', () => {
    expect(auditEventTimeMillis(1767225600)).toBe(1767225600000)
    expect(auditEventTimeMillis(1767225600000)).toBe(1767225600000)
    expect(auditEventTimeMillis(0)).toBe(0)
    expect(auditEventTimeMillis(Number.NaN)).toBeNaN()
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
