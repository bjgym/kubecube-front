import { expect, it } from 'vitest'
import { canPrune, upstreamTestReason } from './maintenance'
import { describeKit, matchesKit } from './kits'
import type { MiddlewareTemplate, ToolSourceJob } from './types'
it('only confirms the completed preview for the displayed revision and candidates', () => {
  const job = {
    id: '1',
    preview: true,
    revision: 'rev',
    status: 'succeeded',
    operation: 'prune',
    reclaimable_bytes: 8,
    prune_candidates: ['abc'],
  } as ToolSourceJob
  expect(canPrune(job, 'rev')).toBe(true)
  for (const status of ['queued', 'running', 'failed']) expect(canPrune({ ...job, status }, 'rev')).toBe(false)
  expect(canPrune(job, 'later')).toBe(false)
  expect(canPrune({ ...job, prune_candidates: [] }, 'rev')).toBe(false)
})
it('only checks a saved online upstream', () => {
  const saved = { id: 'a', base_url: 'https://example.test', credentials_secret: 'secret' }
  expect(upstreamTestReason(true, saved, saved)).toBeTruthy()
  expect(upstreamTestReason(false, { ...saved, base_url: 'https://other.test' }, saved)).toBeTruthy()
  expect(upstreamTestReason(false, saved, saved)).toBe('')
})
it('finds kits by intent and shows selected template connection defaults', () => {
  for (const [name, term] of [
    ['loki', '日志'],
    ['jaeger', '追踪'],
    ['nacos', '注册中心'],
    ['rabbitmq', 'AMQP'],
  ]) {
    const t = { name, defaults: { port: 5672, storage_size: '10Gi' } } as unknown as MiddlewareTemplate
    expect(matchesKit(t, term)).toBe(true)
    expect(describeKit(t).summary).toContain('5672')
    expect(describeKit(t).summary).toContain('10Gi')
  }
})
