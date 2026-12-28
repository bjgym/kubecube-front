import { describe, expect, it, vi } from 'vitest'
import type { KubeResource } from '@/types/api'
import {
  describeSelector,
  matchesSelector,
  policyDirections,
  policyListQueue,
  policyTargets,
  readPolicy,
  summarizePolicy,
} from '@/plugins/netmgmt/domain/policy-reader'

describe('NetworkPolicy reader', () => {
  it('distinguishes isolation with zero rules, an unrestricted rule and an inactive direction', () => {
    expect(readPolicy({ spec: { podSelector: {} } })).toEqual({
      allPods: true,
      target: '本命名空间中的全部 Pod',
      ingress: { active: true, rules: [] },
      egress: { active: false, rules: [] },
    })
    const object = { spec: { egress: [{}] } }
    expect(readPolicy(object).egress).toEqual({
      active: true,
      rules: [{ allPeers: true, allPorts: true, peers: ['所有目标'], ports: ['所有协议和端口'] }],
    })
    const summary = summarizePolicy(object)
    expect(policyDirections(summary.policyTypes, summary.egressRuleCount)).toEqual({ ingress: true, egress: true })
    expect(policyDirections(['Egress'], 0)).toEqual({ ingress: false, egress: true })
  })
  it('keeps alternatives separate from selectors that must match the same peer', () => {
    const { ingress } = readPolicy({
      spec: {
        ingress: [
          {
            from: [
              { podSelector: {} },
              { namespaceSelector: {} },
              { namespaceSelector: { matchLabels: { team: 'ops' } }, podSelector: { matchLabels: { app: 'web' } } },
            ],
          },
          {
            from: [{ ipBlock: { cidr: '10.0.0.0/8', except: ['10.1.0.0/16'] } }],
            ports: [{ port: 80, endPort: 90 }, { port: 'https' }, { protocol: 'UDP' }],
          },
          { from: [], ports: [] },
        ],
      },
    })
    expect(ingress.rules[0].peers).toEqual([
      '本命名空间中的全部 Pod',
      '所有命名空间中的全部 Pod',
      '满足「team=ops」的命名空间中的 Pod「app=web」',
    ])
    expect(ingress.rules[1]).toEqual({
      allPeers: false,
      allPorts: false,
      peers: ['10.0.0.0/8（排除 10.1.0.0/16）'],
      ports: ['TCP 80–90', 'TCP 命名端口 https', 'UDP 全部端口'],
    })
    expect(ingress.rules[2]).toEqual({
      allPeers: true,
      allPorts: true,
      peers: ['所有来源'],
      ports: ['所有协议和端口'],
    })
  })
  it('evaluates all label requirements conjunctively including missing and empty labels', () => {
    const selector = {
      matchLabels: { app: 'web', flag: '' },
      matchExpressions: [
        { key: 'team', operator: 'In', values: ['shop', 'ops'] },
        { key: 'tier', operator: 'NotIn', values: ['admin'] },
        { key: 'owner', operator: 'Exists' },
        { key: 'test', operator: 'DoesNotExist' },
      ],
    }
    const labels = { app: 'web', flag: '', team: 'ops', owner: '' }
    expect(describeSelector(selector)).toContain('app=web 且 flag="" 且 team 属于（shop、ops）')
    expect(matchesSelector(selector, labels)).toBe(true)
    expect(matchesSelector(selector, { ...labels, tier: 'admin' })).toBe(false)
    expect(matchesSelector(selector, { ...labels, team: 'other' })).toBe(false)
    expect(matchesSelector(selector, { ...labels, test: '' })).toBe(false)
    expect(matchesSelector(selector, { app: 'web', team: 'ops', owner: '' })).toBe(false)
    expect(matchesSelector({ matchExpressions: [{ key: 'constructor', operator: 'Exists' }] }, {})).toBe(false)
    expect(matchesSelector({ matchExpressions: [{ key: 'x', operator: 'Future' }] }, {})).toBe(false)
    expect(matchesSelector({ matchLabels: 'not a map' }, {})).toBe(false)
  })
  it('limits overlap to the current namespace and to the actual labels on each replica', () => {
    const policy = { metadata: { name: 'web', namespace: 'shop' }, spec: { podSelector: { matchLabels: { app: 'web' } } } }
    const next = {
      metadata: { name: 'canary', namespace: 'shop' },
      spec: { policyTypes: ['Egress'], podSelector: { matchLabels: { lane: 'canary' } } },
    }
    const ownerReferences = [
      { kind: 'Job', name: 'unrelated' },
      { kind: 'ReplicaSet', name: 'web-v2', controller: true },
    ]
    const pods: KubeResource[] = [
      { metadata: { name: 'web-1', namespace: 'shop', labels: { app: 'web', lane: 'canary' }, ownerReferences } },
      { metadata: { name: 'web-2', namespace: 'shop', labels: { app: 'web' }, ownerReferences } },
      { metadata: { name: 'web-3', namespace: 'elsewhere', labels: { app: 'web' } } },
      { metadata: { name: 'web-4', namespace: 'shop', labels: { app: 'worker' } } },
    ]
    const other = { ...next, metadata: { namespace: 'elsewhere', name: 'foreign' } }
    const targets = policyTargets(policy, 'shop', pods, [policy, next, other])
    expect(targets.map((item) => item.name)).toEqual(['web-1', 'web-2'])
    expect(targets[0].workload).toEqual({ kind: 'ReplicaSet', name: 'web-v2', namespace: 'shop' })
    expect(targets[0].policies).toMatchObject([{ name: 'canary', directions: { ingress: false, egress: true } }])
    expect(targets[1].policies).toEqual([])
  })
  it('bounds concurrent reads, frees failed slots and skips abandoned namespace requests', async () => {
    const enqueue = policyListQueue()
    const signal = new AbortController().signal
    const abort = new AbortController()
    const skipped = vi.fn(async () => 0)
    let active = 0,
      peak = 0
    const reads = Array.from({ length: 10 }, (_, i) =>
      enqueue(signal, async () => {
        active++
        peak = Math.max(peak, active)
        await Promise.resolve()
        active--
        if (i === 2) throw new Error('forbidden')
        return i
      }),
    )
    reads.push(enqueue(abort.signal, skipped))
    abort.abort()
    const results = await Promise.allSettled(reads)
    expect(peak).toBe(4)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(9)
    expect(skipped).not.toHaveBeenCalled()
    await expect(enqueue(signal, async () => 11)).resolves.toBe(11)
  })
})
