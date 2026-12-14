import { describe, expect, it } from 'vitest'
import { availableFields, logTotal, normalizeHits, normalizeLevel } from '@/domain/log-hit'

describe('log level normalization', () => {
  it('maps the aliases different agents write onto one word', () => {
    expect(normalizeLevel('warning')).toBe('WARN')
    expect(normalizeLevel('warn')).toBe('WARN')
    expect(normalizeLevel('err')).toBe('ERROR')
    expect(normalizeLevel('critical')).toBe('CRITICAL')
    expect(normalizeLevel('info')).toBe('INFO')
  })

  it('infers a level from the message when the field is missing', () => {
    expect(normalizeLevel(undefined, '2026-12-14 ERROR failed to connect')).toBe('ERROR')
    expect(normalizeLevel('', 'request completed')).toBe('INFO')
  })

  it('keeps an unknown level as it was written', () => {
    expect(normalizeLevel('verbose')).toBe('VERBOSE')
  })
})

describe('log total', () => {
  it('reads a plain number', () => {
    expect(logTotal(123, 200)).toBe(123)
    expect(logTotal('456', 200)).toBe(456)
  })

  it('reads the Elasticsearch total object instead of turning it into NaN', () => {
    expect(logTotal({ value: 1234, relation: 'eq' }, 200)).toBe(1234)
    expect(logTotal({ value: 10000, relation: 'gte' }, 200)).toBe(10000)
  })

  it('falls back to the page size only when nothing is reported', () => {
    expect(logTotal(undefined, 200)).toBe(200)
    expect(logTotal(null, 200)).toBe(200)
    expect(logTotal({}, 200)).toBe(200)
    expect(logTotal('not-a-number', 200)).toBe(200)
  })
})

describe('normalizeHits', () => {
  it('wraps each raw hit with its resolved columns', () => {
    const result = normalizeHits({
      total: { value: 2, relation: 'eq' },
      hits: {
        hits: [
          {
            _id: 'a',
            _source: {
              '@timestamp': '2026-12-14T01:00:00Z',
              level: 'warning',
              message: 'slow request',
              kubernetes: { pod_name: 'shop-web-1' },
            },
          },
          { _source: { message: 'fatal crash', severity: 'fatal' } },
        ],
      },
    })
    expect(result.total).toBe(2)
    expect(result.items[0]).toMatchObject({ level: 'WARN', pod: 'shop-web-1', message: 'slow request' })
    expect(result.items[1]).toMatchObject({ level: 'FATAL', message: 'fatal crash' })
  })

  it('recognises the other envelopes Logseer has answered with', () => {
    expect(normalizeHits({ data: { hits: { hits: [{ _source: { message: 'x' } }] } } }).items).toHaveLength(1)
    expect(normalizeHits({ logs: [{ message: 'y' }] }).items).toHaveLength(1)
    expect(normalizeHits({ items: [{ message: 'z' }] }).items).toHaveLength(1)
  })

  it('reports an unrecognised envelope instead of a silent empty page', () => {
    expect(normalizeHits({ somethingElse: true }).unrecognized).toBe(true)
    expect(normalizeHits({ items: [] }).unrecognized).toBe(false)
  })

  it('reads the field list the search returned', () => {
    expect(availableFields({ availableFields: ['message', 'level'] })).toEqual(['message', 'level'])
    expect(availableFields({ fields: ['pod'] })).toEqual(['pod'])
    expect(availableFields({})).toEqual([])
  })
})
