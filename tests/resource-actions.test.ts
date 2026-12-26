import { expect, it, vi } from 'vitest'
import {
  changedLines,
  deleteSelected,
  objectIdentity,
  podImpact,
  restartImpact,
  validReplicas,
  validateObjectEdit,
} from '@/domain/resource-actions'
import { jobPhase, pvcFacts, replicaLabel, workloadFacts } from '@/domain/resource-facts'
import { jobState } from '@/domain/event-scope'
import type { KubeResource } from '@/types/api'

const obj = (name: string, spec = {}, status = {}): KubeResource => ({ metadata: { name, namespace: 'team' }, spec, status })
it('confirms names and retries only failed rows', async () => {
  const items = ['one', 'two', 'three'].map((n) => obj(n))
  expect(objectIdentity('west', 'other', 'Pod', items[1]!)).toBe('west / team / Pod / two')
  const remove = vi.fn(async (item: KubeResource) => {
    if (item.metadata.name === 'two') throw Error('busy')
  })
  const failed = await deleteSelected(items, remove)
  expect(failed).toEqual([{ item: items[1], error: 'busy' }])
  await deleteSelected(
    failed.map((r) => r.item),
    remove,
  )
  expect(remove.mock.calls.map(([row]) => row.metadata.name)).toEqual(['one', 'two', 'three', 'two'])
})
it('protects identities and describes pod ownership and restart strategies', () => {
  const old = obj('one')
  expect(() => validateObjectEdit(old, obj('two'))).toThrow('名称')
  expect(() => validateObjectEdit(old, { ...old, metadata: { ...old.metadata, namespace: 'other' } })).toThrow('命名空间')
  expect(changedLines('a\nb\nc', 'a\nd\nc')).toBe('- b\n+ d')
  expect(podImpact(old, true)).toContain('未发现控制器')
  expect(restartImpact(obj('x', { strategy: { type: 'Recreate' } }))).toContain('中断')
  expect(restartImpact(obj('x', { updateStrategy: { type: 'OnDelete' } }))).toContain('手动')
  expect([null, 0, 1.5, -1, 5].map(validReplicas)).toEqual([false, true, false, false, true])
})
it('reports actual readiness and capacity independently from the request', () => {
  expect(replicaLabel(obj('x', { replicas: 5 }, { readyReplicas: 2, replicas: 2 }))).toContain('2/5 · 当前 2')
  for (const n of [2, 3]) {
    const daemon = obj('x', {}, { numberReady: n, desiredNumberScheduled: 3 })
    expect(replicaLabel(daemon, true)).toContain(n + '/3')
    expect(workloadFacts(daemon, 'daemonsets')[0]?.value).toBe(n + ' / 3')
  }
  expect(replicaLabel(obj('x'), true)).toContain('待确认')
  const pvc = obj('x', { resources: { requests: { storage: '20Gi' } } }, { capacity: { storage: '10Gi' } })
  expect(pvcFacts(pvc).map((item) => item.value)).toEqual(expect.arrayContaining(['20Gi', '10Gi']))
  expect(pvcFacts({ ...pvc, status: {} }).find((f) => f.key === 'capacity')?.value).toBe('待确认')
})
it('uses identical job phases in list, facts and filters', () => {
  const states = [{ succeeded: 1, active: 3 }, { succeeded: 5 }, { conditions: [{ type: 'Failed', status: 'True' }] }]
  expect(states.map((status) => jobState(jobPhase(obj('x', { completions: 5 }, status))))).toEqual(['running', 'completed', 'failed'])
})
