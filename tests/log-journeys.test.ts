import { describe, it, expect } from 'vitest'
import { logSearchHref, logFilters, logLinkFilters, readSavedQueries, type SavedLogQuery } from '@/domain/log-query'
const saved: SavedLogQuery = {
  name: 'prod',
  mode: 'stream',
  autoRefresh: false,
  refreshMs: 30000,
  pod: 'shop-1',
  container: 'app',
  path: '/tmp/rt.log',
  keyword: 'A B #1',
  level: 'WARN',
  task: 'app-stdout',
  from: 123,
  to: 456,
  rangeMs: 900000,
}
describe('saved log scopes and URL transitions', () => {
  it('opens a stream even without prior interaction', () => {
    expect(logLinkFilters('?cluster=demo', 'stream')).toMatchObject({ run: true, mode: 'stream', autoRefresh: true })
    expect(logLinkFilters('', 'trace')).toMatchObject({ mode: 'trace', run: false, autoRefresh: false })
  })
  it('retains the full saved condition and replaces unrelated route parameters', () => {
    const [favorite] = readSavedQueries(JSON.stringify([saved]), 1)
    expect(favorite).toEqual(saved)
    const path = logSearchHref('?namespace=team&cluster=prod&task=wrong&container=wrong&fromPvc=old', favorite!)
    expect(path).toMatch(/^\/control\/lens\/stream\?cluster=prod&namespace=team/)
    expect(path).not.toMatch(/wrong|fromPvc/)
    const recovered = logLinkFilters(path.split('?')[1]!, 'stream')
    expect({ ...recovered, name: 'prod' }).toMatchObject(saved)
    expect(logFilters(recovered, 'prod', 'team')).toEqual(
      [
        'cluster_name=prod',
        'namespace=team',
        'pod=shop-1',
        'container=app',
        'log_path=/tmp/rt.log',
        'level=WARN',
        'logconfig=app-stdout',
      ].map((pair) => ({ key: pair.split('=')[0], operator: 'is', value: pair.split('=')[1] })),
    )
  })
  it('drops stale conditions and malformed dates when reset', () => {
    const href = logSearchHref('?namespace=team&cluster=prod&container=old&pod=old', { mode: 'normal' })
    expect(logFilters(logLinkFilters(href.split('?')[1]!, 'normal'), 'prod', 'team').map((r) => r.key)).toEqual([
      'cluster_name',
      'namespace',
    ])
    expect(logLinkFilters('?from=675&to=123', 'normal').from).toBeUndefined()
  })
})
