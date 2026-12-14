import { describe, expect, it } from 'vitest'
import {
  defaultRangeMs,
  exportFileName,
  logsToCsv,
  LOG_LEVELS,
  modePrompt,
  modeRequest,
  readSavedQueries,
  removeSavedQuery,
  SAVED_QUERY_KEY,
  searchText,
  shouldPoll,
  upsertSavedQuery,
  type SavedLogQuery,
} from '@/domain/log-query'
import type { LogHit } from '@/domain/log-hit'

const hit = (overrides: Partial<LogHit> = {}): LogHit =>
  ({
    id: '1',
    timestamp: '2026-01-01T00:00:00Z',
    level: 'ERROR',
    message: 'boom, "quoted"',
    pod: 'shop-web',
    container: 'app',
    raw: {},
    ...overrides,
  }) as LogHit

describe('search modes', () => {
  it('asks for a newest-first page in search mode', () => {
    expect(modeRequest('normal')).toMatchObject({ sort: 'desc', size: 20 })
  })

  it('asks for an oldest-first burst in stream mode', () => {
    expect(modeRequest('stream')).toMatchObject({ sort: 'asc', size: 200, from: 0 })
  })

  it('quotes a trace id so it matches exactly, not as full text', () => {
    expect(searchText('trace', 'abc123')).toBe('"abc123"')
    expect(searchText('trace', '"abc123"')).toBe('"abc123"')
    expect(searchText('trace', '  ')).toBe('')
    expect(searchText('normal', ' timeout ')).toBe('timeout')
  })

  it('prompts before a trace search with no id', () => {
    expect(modePrompt('trace', '')).toContain('Trace ID')
    expect(modePrompt('trace', 'abc')).toBeNull()
    expect(modePrompt('normal', '')).toBeNull()
  })

  it('keeps the level list the filter offered', () => {
    expect(LOG_LEVELS).toContain('ERROR')
    expect(LOG_LEVELS).toContain('WARN')
  })

  it('opens each mode at its own range', () => {
    expect(defaultRangeMs('stream')).toBe(15 * 60_000)
    expect(defaultRangeMs('normal')).toBe(60 * 60_000)
  })
})

describe('saved queries', () => {
  const entry: SavedLogQuery = { name: 'orders', keyword: 'timeout', level: 'ERROR', pod: 'shop-web', task: 'all', rangeMs: 3_600_000 }

  it('adds a favourite and replaces one with the same name', () => {
    expect(upsertSavedQuery([], entry)).toEqual([entry])
    const updated = { ...entry, keyword: 'refused' }
    expect(upsertSavedQuery([entry], updated)).toEqual([updated])
    expect(upsertSavedQuery([entry, { ...entry, name: 'other' }], updated)).toHaveLength(2)
  })

  it('removes by name', () => {
    expect(removeSavedQuery([entry, { ...entry, name: 'other' }], 'orders')).toHaveLength(1)
  })

  it('reads a stored list and drops unusable entries', () => {
    const good = JSON.stringify([entry, { name: '' }, { nope: 1 }, { name: 'x', rangeMs: -5 }])
    expect(readSavedQueries(good, 60_000)).toHaveLength(2)
    expect(readSavedQueries(good, 60_000)[1]).toEqual({
      name: 'x',
      keyword: '',
      level: '',
      pod: '',
      task: 'all',
      rangeMs: 60_000,
    })
  })

  it('survives a corrupt or absent entry', () => {
    expect(readSavedQueries(null, 1000)).toEqual([])
    expect(readSavedQueries('not json', 1000)).toEqual([])
    expect(readSavedQueries('{}', 1000)).toEqual([])
    expect(SAVED_QUERY_KEY).toBe('kubecube-log-queries')
  })
})

describe('CSV export', () => {
  it('quotes cells so commas and quotes survive', () => {
    expect(logsToCsv([hit()], (value) => value)).toBe(
      ['"timestamp","level","pod","message"', '"2026-01-01T00:00:00Z","ERROR","shop-web","boom, ""quoted"""'].join('\n'),
    )
  })

  it('escapes a quote by doubling it', () => {
    expect(logsToCsv([hit({ message: 'say "hi"' })], (value) => value)).toContain('"say ""hi"""')
  })

  it('names the file with the mode and the time, so two exports differ', () => {
    expect(exportFileName('normal', new Date(2026, 0, 2, 3, 4, 5))).toBe('logs-normal-20260102-030405.csv')
    expect(exportFileName('stream', new Date(2026, 0, 2, 3, 4, 6))).not.toBe(exportFileName('stream', new Date(2026, 0, 2, 3, 4, 5)))
  })
})

describe('polling', () => {
  it('polls only a visible live stream with auto refresh on', () => {
    expect(shouldPoll('stream', true, true)).toBe(true)
    expect(shouldPoll('stream', true, false)).toBe(false)
    expect(shouldPoll('stream', false, true)).toBe(false)
    expect(shouldPoll('normal', true, true)).toBe(false)
  })
})
