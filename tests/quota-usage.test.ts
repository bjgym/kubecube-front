import { describe, expect, it } from 'vitest'
import { quotaTight, quotaUsageRows, tightestRow } from '@/domain/quota-usage'
import type { KubeResource } from '@/types/api'

const quota = {
  metadata: { name: 'digital-retail.pivot-cluster' },
  spec: { hard: { 'requests.cpu': '8', 'requests.memory': '32Gi', pods: '100' } },
  status: { used: { 'requests.cpu': '6', 'requests.memory': '8Gi', pods: '12' } },
} as unknown as KubeResource

describe('quota usage rows', () => {
  it('reads the used amount and the hard limit in the same unit', () => {
    const rows = quotaUsageRows(quota)
    expect(rows.find((row) => row.key === 'requests.cpu')?.text).toBe('6 / 8 Cores（75%）')
    expect(rows.find((row) => row.key === 'requests.memory')?.text).toBe('8 / 32 GiB（25%）')
    expect(rows.find((row) => row.key === 'pods')?.text).toBe('12 / 100 个（12%）')
  })

  it('omits a metric the quota does not mention', () => {
    expect(quotaUsageRows(quota).map((row) => row.key)).toEqual(['requests.cpu', 'requests.memory', 'pods'])
  })

  it('says a used amount has no limit rather than dividing by zero', () => {
    const usedOnly = {
      metadata: { name: 'q' },
      spec: { hard: {} },
      status: { used: { 'requests.cpu': '2' } },
    } as unknown as KubeResource
    const row = quotaUsageRows(usedOnly)[0]!
    expect(row.ratio).toBeNull()
    expect(row.text).toContain('未设上限')
  })

  it('returns nothing for a tenant with no quota at all', () => {
    expect(quotaUsageRows(undefined)).toEqual([])
    expect(quotaUsageRows({ metadata: { name: 'q' } } as unknown as KubeResource)).toEqual([])
  })
})

describe('quota pressure', () => {
  it('flags a quota at or over the threshold', () => {
    const rows = quotaUsageRows(quota)
    expect(quotaTight(rows.find((row) => row.key === 'requests.cpu')!)).toBe(false)
    expect(quotaTight({ ...rows[0]!, ratio: 0.85 })).toBe(true)
    expect(quotaTight({ ...rows[0]!, ratio: null })).toBe(false)
  })

  it('names the most-constrained metric so a row can summarise itself', () => {
    const rows = quotaUsageRows(quota)
    expect(tightestRow(rows)?.key).toBe('requests.cpu')
    expect(tightestRow([])).toBeNull()
  })
})
