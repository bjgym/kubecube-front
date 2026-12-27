import { describe, it, expect } from 'vitest'
import { normalizeImpactDiff } from '@/plugins/netmgmt/domain/normalize'
import { draftFromObject, draftToCandidate } from '@/plugins/netmgmt/domain/policy-form'
import {
  canTransferWizard,
  existingRestrictions,
  replaceRule,
  replacementOptions,
  selectWorkload,
  startWizard,
  wizardPlan,
} from '@/plugins/netmgmt/domain/policy-wizard'
import { interruptionCount, reviewedPath } from '@/plugins/netmgmt/domain/write-state'
import type { ExternalCIDRChange, PolicyListItem, WorkloadItem } from '@/plugins/netmgmt/domain/types'

function workload(name: string, namespace = 'shop', labels = { app: name } as Record<string, string>): WorkloadItem {
  return {
    workload: { kind: 'Deployment', namespace, name },
    pods: [{ name: name + '-1', labels, hostNetwork: false, containerPorts: [] }],
  }
}
const web = workload('web')
const cache = workload('cache')
const seed = { from: web.workload, to: cache.workload, protocol: 'TCP', port: '6379' }
const plan = wizardPlan('shop', startWizard(seed), [web, cache])
const old = { from: [{ podSelector: { matchLabels: { app: 'jobs' } } }], ports: [{ port: 443 }] }
const unrelated = { from: [{ podSelector: { matchExpressions: [{ key: 'service', operator: 'Exists' }] } }] }
const spec = { podSelector: { matchLabels: { app: 'cache' } }, ingress: [unrelated, old], policyTypes: ['Ingress'] }
const policy: PolicyListItem = {
  uid: 'id',
  resourceVersion: '17',
  name: 'access',
  namespace: 'shop',
  spec,
  ruleSummary: { policyTypes: ['Ingress'], podSelector: 'app=cache', ingressRuleCount: 2, egressRuleCount: 0 },
}
const detail = {
  targetUID: 'id',
  targetResourceVersion: '17',
  object: {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name: 'access', namespace: 'shop', annotations: { note: 'keep' } },
    spec,
  },
}

describe('workload policy wizard', () => {
  it('opens blank expert modes but never converts partial inputs into whole-namespace isolation', () => {
    const empty = startWizard()
    expect(canTransferWizard(empty, wizardPlan('shop', empty, []), false)).toBe(true)
    const partial = { ...empty, to: cache.workload, name: 'only-cache' }
    const incomplete = wizardPlan('shop', partial, [web, cache])
    expect(canTransferWizard(partial, incomplete, true)).toBe(false)
    expect(incomplete.draft.podSelector).toEqual([{ key: 'app', value: 'cache' }])
    const complete = { ...startWizard(seed), name: partial.name }
    const ready = wizardPlan('shop', complete, [web, cache])
    expect(canTransferWizard(complete, ready, false)).toBe(false)
    expect(canTransferWizard(complete, ready, true)).toBe(true)
    expect(canTransferWizard({ ...complete, replace: 'selected' }, ready, true)).toBe(false)
    expect(draftToCandidate(ready.draft)).toMatchObject({
      metadata: { name: partial.name },
      spec: { podSelector: { matchLabels: { app: 'cache' } }, ingress: [{ from: [{ podSelector: { matchLabels: { app: 'web' } } }] }] },
    })
  })

  it('only selects a stable, unique set of all the replicas', () => {
    const item = workload('public', 'shop', { app: 'web', tier: 'public', 'pod-template-hash': '12' })
    item.pods.push({ ...item.pods[0], name: 'public-2', labels: { app: 'web', tier: 'public', 'pod-template-hash': '34' } })
    expect(selectWorkload(item.workload, [item, web]).labels).toEqual([
      { key: 'app', value: 'web' },
      { key: 'tier', value: 'public' },
    ])
    item.pods[1].labels.tier = 'other'
    expect(selectWorkload(item.workload, [item, web]).error).toContain('共同标签')
    const host = workload('host')
    host.pods[0].hostNetwork = true
    expect(selectWorkload(host.workload, [host]).error).toContain('主机网络')
    expect(selectWorkload(cache.workload, [web]).error).toContain('Pod')
  })

  it('uses target ingress by default and keeps a cross-namespace peer on the same selector', () => {
    expect(plan.errors).toEqual([])
    expect(draftToCandidate(plan.draft)).toMatchObject({
      metadata: { name: 'allow-web-to-cache-tcp-6379', namespace: 'shop' },
      spec: {
        podSelector: { matchLabels: { app: 'cache' } },
        policyTypes: ['Ingress'],
        ingress: [{ from: [{ podSelector: { matchLabels: { app: 'web' } } }], ports: [{ protocol: 'TCP', port: 6379 }] }],
      },
    })
    const remote = workload('dns', 'system')
    const values = startWizard({ ...seed, to: remote.workload, port: '53', protocol: 'UDP' }, 'egress')
    const egress = wizardPlan('shop', values, [web, remote])
    expect(egress.errors).toEqual([])
    expect(draftToCandidate(egress.draft).spec).toEqual({
      podSelector: { matchLabels: { app: 'web' } },
      policyTypes: ['Egress'],
      egress: [
        {
          to: [
            {
              namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'system' } },
              podSelector: { matchLabels: { app: 'dns' } },
            },
          ],
          ports: [{ protocol: 'UDP', port: 53 }],
        },
      ],
    })
    expect(wizardPlan('shop', { ...values, direction: 'ingress' }, [web, remote]).errors).not.toEqual([])
    expect(wizardPlan('shop', { ...values, port: '65536' }, [web, remote]).errors).not.toEqual([])
  })

  it('isolates only the intended replicas and distinguishes unknown, first and additive coverage', () => {
    const values = { ...startWizard(seed), isolate: true }
    const isolated = wizardPlan('shop', values, [cache])
    expect(isolated.errors).toEqual([])
    expect(draftToCandidate(isolated.draft).spec).toEqual({ podSelector: { matchLabels: { app: 'cache' } }, policyTypes: ['Ingress'] })
    expect(isolated.seed).toBeUndefined()
    expect(existingRestrictions(isolated, 'ingress', [{ ...policy, spec: undefined }])).toBeUndefined()
    expect(existingRestrictions(isolated, 'ingress', [{ ...policy, spec: { ...spec, policyTypes: ['Egress'] } }])).toEqual({
      policies: [],
      first: 1,
    })
    expect(existingRestrictions(isolated, 'ingress', [policy])).toEqual({ policies: [policy], first: 0 })
    expect(replacementOptions(isolated, 'ingress', [policy])).toEqual([])
  })

  it('replaces exactly one selected rule, keeps raw siblings and refuses stale identifiers or rule index', () => {
    const options = replacementOptions(plan, 'ingress', [policy])
    expect(options).toHaveLength(1)
    expect(options[0].index).toBe(1)
    const candidate = replaceRule(plan, 'ingress', options[0], detail)
    expect(candidate).toEqual({
      ...detail.object,
      spec: {
        ...spec,
        ingress: [unrelated, { from: [{ podSelector: { matchLabels: { app: 'web' } } }], ports: [{ port: 6379, protocol: 'TCP' }] }],
      },
    })
    expect(detail.object.spec.ingress[1]).toEqual(old)
    expect(replaceRule(plan, 'ingress', options[0], { ...detail, targetUID: 'different' })).toBeNull()
    expect(replaceRule(plan, 'ingress', options[0], { ...detail, targetResourceVersion: '18' })).toBeNull()
    expect(
      replaceRule(plan, 'ingress', options[0], { ...detail, object: { ...detail.object, spec: { ...spec, ingress: [old, unrelated] } } }),
    ).toBeNull()
    expect(replaceRule(plan, 'ingress', undefined, detail)).toBeNull()
  })

  it('never replaces wider targets, unrestricted rules, expressions, a port range, or an identical grant', () => {
    expect(replacementOptions(plan, 'ingress', [{ ...policy, spec: { ...spec, podSelector: {} } }])).toEqual([])
    const ingress = [
      {},
      unrelated,
      { ...old, ports: [{ port: 443, endPort: 455 }] },
      { ...old, ports: [{ port: 443 }, { port: 444 }] },
      { from: [{ podSelector: {} }], ports: [{ port: 443 }] },
      { from: [{ podSelector: { matchLabels: { app: 'web' } } }], ports: [{ port: 6379 }] },
    ]
    expect(replacementOptions(plan, 'ingress', [{ ...policy, spec: { ...spec, ingress } }])).toEqual([])
  })

  it('accepts reordered keys and implicit TCP, rejects a changed protocol at the selected index', () => {
    const replacement = replacementOptions(plan, 'ingress', [policy])[0]
    const original = (protocol: string) => ({
      ...detail,
      object: { ...detail.object, spec: { ...spec, ingress: [unrelated, { ports: [{ protocol, port: 443 }], from: old.from }] } },
    })
    expect(replaceRule(plan, 'ingress', replacement, original('TCP'))).not.toBeNull()
    expect(replaceRule(plan, 'ingress', replacement, original('UDP'))).toBeNull()
  })

  it('preserves named destination ports when entering from a diagnosis and on the reviewed path', () => {
    const named = { ...seed, port: 'redis-tls' }
    const next = wizardPlan('shop', startWizard(named), [web, cache])
    expect(next.errors).toEqual([])
    expect(next.seed).toEqual(named)
    expect(draftToCandidate(next.draft)).toMatchObject({ spec: { ingress: [{ ports: [{ protocol: 'TCP', port: 'redis-tls' }] }] } })
    expect(wizardPlan('shop', startWizard({ ...seed, port: 'bad--port' }), [web, cache]).errors).not.toEqual([])
  })

  it('keeps unmapped and type-sensitive fields in JSON mode', () => {
    const object = { ...detail.object, extra: 'opaque', spec: { ...spec, ingress: [{ ports: [{ port: '443' }] }] } }
    expect(draftFromObject(object, 'shop').unrepresentable).toEqual(['对象.extra', 'ingress[0].ports[0]'])
  })
})

describe('preview interruption confirmation', () => {
  const tcp = (from: number, to?: number) => ({ protocol: 'TCP', allPorts: false, ports: [{ from, to }] })
  const pair = { src: web.workload, dst: cache.workload }
  it('compares the union of ranges by protocol, counting replica and external reductions', () => {
    const impact = normalizeImpactDiff({
      removed: [{ ...pair, before: [tcp(80)] }],
      changed: [
        { ...pair, before: [tcp(80, 90)], after: [tcp(79, 84), tcp(85, 91)] },
        { ...pair, before: [tcp(80, 90)], after: [tcp(79, 84), tcp(86, 91)] },
        { ...pair, before: [tcp(443)], after: [{ protocol: 'UDP', allPorts: true }] },
        { ...pair, before: [tcp(80)], after: [{ protocol: '*', allPorts: true }] },
      ],
      intraWorkload: [
        { workload: web.workload, before: [tcp(443)], after: [] },
        { workload: cache.workload, after: [tcp(80)] },
      ],
      externalCidrs: {
        changed: [
          {
            workload: cache.workload,
            protocol: 'TCP',
            direction: 'egress',
            cidrs: ['192.0.2.0/24'],
            beforePorts: [{ from: 0, to: 65535 }],
            afterPorts: [{ from: 443 }],
          },
        ],
      },
    })
    expect(interruptionCount(impact)).toBe(5)
  })
  describe('external CIDR protocol changes', () => {
    const cidrs = ['192.0.2.0/24', '198.51.100.0/24']
    const scope = { workload: cache.workload, direction: 'egress', hostNetwork: false, cidrs }
    const tcpRemoved = { ...scope, protocol: 'TCP', beforePorts: [{ from: 3306, to: 3307 }], afterPorts: [] }
    const allAdded = {
      ...scope,
      cidrs: [...cidrs].reverse(),
      protocol: '*',
      beforePorts: [],
      afterPorts: [{ from: 0, to: 65535 }],
    }
    const count = (...changed: ExternalCIDRChange[]) => interruptionCount(normalizeImpactDiff({ externalCidrs: { changed } }))

    it('allows TCP to expand to all protocols across rows for the same CIDR set in any order', () => {
      expect(count(tcpRemoved, allAdded)).toBe(0)
    })
    it('counts one interruption when all protocols narrow to TCP 3306–3307', () => {
      expect(
        count(
          { ...allAdded, beforePorts: allAdded.afterPorts, afterPorts: [] },
          { ...tcpRemoved, beforePorts: [], afterPorts: tcpRemoved.beforePorts },
        ),
      ).toBe(1)
    })
    it.each([{ direction: 'ingress' }, { cidrs: ['192.0.2.0/24', '203.0.113.0/24'] }, { workload: web.workload }, { hostNetwork: true }])(
      'keeps the TCP interruption when the wildcard applies to a different scope %o',
      (override) => {
        expect(count(tcpRemoved, { ...allAdded, ...override })).toBe(1)
      },
    )
  })
  it('only reports a selected path verdict when the matching workload pair is present in the diff', () => {
    const diff = normalizeImpactDiff({ changed: [{ ...pair, before: [tcp(6379)], after: [tcp(6380)] }] })
    expect(reviewedPath(diff, seed)).toEqual({ before: true, after: false })
    expect(reviewedPath(diff, { ...seed, port: '6380' })).toEqual({ before: false, after: true })
    expect(reviewedPath(diff, { ...seed, to: web.workload })).toBeUndefined()
    expect(reviewedPath(diff, { ...seed, from: cache.workload, to: web.workload })).toBeUndefined()
    expect(interruptionCount(normalizeImpactDiff({ added: [{ ...pair, after: [tcp(6379)] }] }))).toBe(0)
  })
})
