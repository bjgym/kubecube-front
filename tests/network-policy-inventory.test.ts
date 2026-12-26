import { describe, expect, it } from 'vitest'
import { filterAccess, groupWorkloads, policiesForWorkload, summarizeAccess } from '@/plugins/netmgmt/domain/inventory'
import { normalizeExplain, normalizePolicies, normalizeWorkloads } from '@/plugins/netmgmt/domain/normalize'
import { summarizePolicy } from '@/plugins/netmgmt/domain/policy-reader'
import type { PolicyListItem } from '@/plugins/netmgmt/domain/types'

const workload = (name: string, namespace = 'shop') => ({
  workload: { kind: 'ReplicaSet', namespace, name: name + '-ab1' },
  pods: ['a', 'b'].map((release) => ({
    name: name + '-' + release,
    labels: { app: name, release },
    hostNetwork: false,
    containerPorts: [],
  })),
})
const web = workload('web')
const db = workload('db')
const groups = groupWorkloads([web, db, workload('web', 'other')])
const selector = (app: string) => ({ matchLabels: { app } })
const policy = (spec: Record<string, unknown>): PolicyListItem => ({
  name: 'allow',
  namespace: 'shop',
  uid: 'p',
  resourceVersion: '3',
  spec,
  ruleSummary: summarizePolicy({ spec }),
})

describe('policy inventory', () => {
  it('keeps broad and partial matches explicit in a namespace-only view', () => {
    const raw = policy({
      podSelector: selector('db'),
      ingress: [
        { from: [{ namespaceSelector: {}, podSelector: selector('web') }] },
        { from: [{ podSelector: { matchLabels: { app: 'web', release: 'a' } } }] },
        { from: [{ podSelector: {} }] },
      ],
    })
    const summary = summarizeAccess(raw, groupWorkloads([web, db]))
    expect(summary.lines[0].from).toContain('所有命名空间')
    expect(summary.lines[1].from).toContain('release=a')
    expect(summary.lines[2].from).toContain('全部 Pod')
    expect(summary.lines.every((l) => l.seed?.from === undefined)).toBe(true)
  })
  it('pairs peers with their own ports and seeds only unambiguous endpoints and ports', () => {
    const raw = policy({
      podSelector: selector('db'),
      ingress: [
        { from: [{ podSelector: selector('web') }], ports: [{ port: 3306 }] },
        {
          from: [{ ipBlock: { cidr: '192.0.2.0/24', except: ['192.0.2.2/32'] } }],
          ports: [{ port: 7000, endPort: 7100, protocol: 'UDP' }],
        },
      ],
    })
    const row = summarizeAccess(normalizePolicies({ total: 1, items: [raw] })[0], groups)
    expect(row.matches?.[0].pods).toHaveLength(2)
    expect(row.lines[0]).toMatchObject({
      from: 'web-ab1',
      to: 'db-ab1',
      ports: ['TCP 3306'],
      seed: { from: web.workload, to: db.workload, port: '3306', protocol: 'TCP' },
    })
    expect(row.lines[1].from).toContain('排除 192.0.2.2/32')
    expect(row.lines[1].seed).toEqual({ to: db.workload, from: undefined })
    expect(filterAccess(row, 'web-ab1 3306', 'ingress')).toHaveLength(1)
    expect(filterAccess(row, '7050', 'all')[0].lines[0]).toBe(row.lines[1])
    expect(filterAccess(row, 'web 7050', 'ingress')).toHaveLength(0)
    expect(filterAccess(row, 'web', 'egress')).toHaveLength(0)
    expect(filterAccess(row, '7101', 'all')).toHaveLength(0)
  })
  it('shows the matching direction and port first without changing the original policy', () => {
    const raw = policy({
      podSelector: selector('web'),
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ ports: [{ port: 443 }] }],
      egress: [{ ports: [{ protocol: 'UDP', port: 53 }] }],
    })
    const row = summarizeAccess(raw, groups)
    expect(filterAccess(row, '', 'egress')[0].lines[0].ports).toEqual(['UDP 53'])
    expect(filterAccess(row, '53', 'all')[0].lines).toEqual([row.lines[1], row.lines[0]])
    expect(filterAccess(row, '53', 'ingress')).toEqual([])
    expect(row.lines[0].ports).toEqual(['TCP 443'])
  })
  it('shows egress from the selected workload and keeps namespace + pod criteria together', () => {
    const other = workload('db', 'other')
    const raw = policy({
      podSelector: selector('web'),
      policyTypes: ['Egress'],
      egress: [{ to: [{ podSelector: selector('db'), namespaceSelector: { matchLabels: { tenant: 'two' } } }], ports: [{ port: 'sql' }] }],
    })
    const result = summarizeAccess(
      raw,
      groupWorkloads(
        [web, db, other],
        [
          { name: 'shop', labels: { tenant: 'one' } },
          { name: 'other', labels: { tenant: 'two' } },
        ],
      ),
    )
    expect(result.lines[0]).toMatchObject({
      from: 'web-ab1',
      to: 'other/db-ab1',
      seed: { from: web.workload, to: other.workload, port: 'sql' },
    })
    expect(summarizeAccess(raw, groups).lines[0].to).toContain('tenant=two')
  })
  it('keeps isolation distinct from unrestricted ingress and only counts matching replicas', () => {
    const raw = policy({ podSelector: { matchLabels: { release: 'b' } }, policyTypes: ['Ingress', 'Egress'], egress: [{}] })
    const rows = summarizeAccess(raw, groups).lines
    expect(rows[0].ports).toEqual([])
    expect(rows[1]).toMatchObject({ to: '所有目标', ports: ['所有协议和端口'] })
    const related = policiesForWorkload(db, [raw, { ...raw, namespace: 'other' }, { ...raw, spec: undefined }])
    expect(related.ingress).toHaveLength(1)
    expect(related.egress[0].pods).toEqual(['db-b'])
    expect(related.incomplete).toBe(true)
  })
  it('rejects truncated, foreign or duplicate Pod lists and contradictory endpoint verdicts', () => {
    expect(normalizeWorkloads({ items: [db], total: 1 }, 'shop')).toEqual([db])
    for (const list of [
      { items: [web], total: 2 },
      { items: [workload('web', 'other')], total: 1 },
      { items: [web, web], total: 2 },
    ]) {
      expect(() => normalizeWorkloads(list, 'shop')).toThrow('工作负载列表不完整')
    }
    const response = normalizeExplain({ verdict: 'denied', sourceEgress: { verdict: 'allowed', basis: 'no-matching-rule' } })
    expect(response.sourceEgress?.verdict).toBe('unknown')
    expect(response.destinationIngress?.verdict).toBe('unknown')
  })
})
