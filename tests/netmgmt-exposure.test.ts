import { describe, expect, it } from 'vitest'
import { exposureGroups, exposureRows } from '@/plugins/netmgmt/domain/exposure'
import { normalizeExposure } from '@/plugins/netmgmt/domain/normalize'
import { formatExposureEntry } from '@/plugins/netmgmt/domain/format'
import { coverageSummary } from '@/plugins/netmgmt/domain/coverage'

const workload = { kind: 'Deployment', namespace: 'shop', name: 'web' }
const item = { workload, ingressProtected: true, egressProtected: true }
const counts = (raw: unknown) =>
  Object.fromEntries(exposureGroups(exposureRows(normalizeExposure(raw))).map(({ value, count }) => [value, count]))

describe('exposure directions and overview counts', () => {
  it('keeps legacy unknown identities without inventing a second policy status', () => {
    const absent = { ...workload, namespace: 'other' }
    const raw = { items: [item], unknown: [workload, absent, absent] }
    expect(exposureRows(normalizeExposure(raw))).toMatchObject([
      { workload, ingressUnknown: true, egressUnknown: true, missing: false },
      { workload: absent, ingressUnknown: true, egressUnknown: true, missing: true },
    ])
    expect(counts(raw)).toEqual({ all: 2, both: 1, open: 0, unprotected: 0, unknown: 2, hostNetwork: 0 })
  })

  it('preserves the known direction and its explicit cluster-wide access', () => {
    const raw = {
      items: [{ ...item, ingressUnknown: true, egressExposure: [{ entireCluster: true, ports: [{ protocol: '*', allPorts: true }] }] }],
      unknown: [workload],
    }
    const [row] = exposureRows(normalizeExposure(raw))
    expect(row).toMatchObject({ ingressUnknown: true, egressUnknown: false })
    expect(formatExposureEntry(row.egressExposure[0])).toBe('整个集群 · 全部协议 全部端口')
    expect(counts(raw)).toMatchObject({ both: 1, unknown: 1, open: 1 })
  })

  it('does not infer a selector or unrestricted ports from missing fields', () => {
    const [row] = exposureRows(
      normalizeExposure({
        items: [{ ...item, ingressExposure: [{ podLabel: { app: 'cache' }, ports: [{ protocol: 'TCP', ports: [] }] }] }],
      }),
    )
    expect(formatExposureEntry(row.ingressExposure[0])).toBe('Pod 标签 app=cache · 无')
    expect(row.ingressExposure[0].namespaceLabel).toBeUndefined()
  })

  it('marks host networking uncertain even when the aggregate list is absent', () => {
    const raw = { items: [{ ...item, hostNetwork: true, egressProtected: false }] }
    expect(exposureRows(normalizeExposure(raw))[0]).toMatchObject({ ingressUnknown: true, egressUnknown: true })
    expect(counts(raw)).toMatchObject({ hostNetwork: 1, unknown: 1, unprotected: 1, both: 0 })
  })

  it('separates analysis scope from permission to submit', () => {
    const { coverage } = normalizeExposure({ coverage: { scope: 'namespace', pairScope: 'same-namespace-only', writeEligible: false } })
    expect(coverageSummary(coverage)).toContain('仅同一命名空间')
    expect(coverageSummary(coverage)).not.toMatch(/禁写|禁止写入/)
  })
})
