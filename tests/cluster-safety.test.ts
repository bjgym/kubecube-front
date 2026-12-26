import { it, expect } from 'vitest'
import { drainPlan, evictTargets, kubeTarget, labelPatch, nodeInputError } from '@/domain/cluster-safety'
it('uses the active context even when its cluster appears second', () => {
  expect(
    kubeTarget(
      'apiVersion: v1\nkind: Config\ncurrent-context: chosen\ncontexts:\n- name: chosen\n  context: {cluster: two}\nclusters:\n- name: one\n  cluster: {server: https://one.local}\n- name: two\n  cluster: {server: https://two.local:6443}',
    ).endpoint,
  ).toBe('https://two.local:6443')
  for (const invalid of [
    '',
    '<html>error</html>',
    'apiVersion: v1\nkind: Config',
    'apiVersion: v1\nkind: Config\ncurrent-context: chosen\ncontexts:\n- name: chosen\n  context: {cluster: two}\nclusters:\n- name: one\n  cluster: {server: https://one.local}\n- name: two\n  cluster: {server: https://two.local:6443}'.replace(
      'current-context: chosen',
      'current-context: stale',
    ),
  ])
    expect(() => kubeTarget(invalid)).toThrow()
})
it('distinguishes removals from empty label values and locates duplicates', () => {
  expect(labelPatch({ obsolete: 'old', kept: 'yes' }, { empty: '', kept: 'yes' })).toEqual({ empty: '', kept: 'yes', obsolete: null })
  expect(nodeInputError('a=1\nb=2\na=3')).toContain('1、3')
  expect(nodeInputError('x=1\nx=2:NoSchedule', true)).toContain('重复')
  expect(nodeInputError('x=1:NoExecute\nx=2:NoSchedule', true)).toBe('')
})
it('isolates skipped pods and preserves each failed eviction for retry', async () => {
  const pod = (name: string, namespace = 'apps', nodeName = 'a') => ({ metadata: { name, namespace }, spec: { nodeName } })
  const ds = { ...pod('ds'), metadata: { ...pod('ds').metadata, ownerReferences: [{ kind: 'DaemonSet' }] } }
  const { targets, skipped } = drainPlan(
    [pod('a'), pod('b'), pod('c'), pod('d'), pod('e'), pod('skip', 'kube-system'), pod('other', 'apps', 'b'), ds],
    'a',
  )
  expect(skipped).toHaveLength(3)
  const result = await evictTargets(targets, async (p) => {
    if (['b', 'e'].includes(p.metadata.name)) throw new Error('blocked')
  })
  expect(result.success).toBe(3)
  expect(result.failures.map((f) => f.pod.metadata.name)).toEqual(['b', 'e'])
})
