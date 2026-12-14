import { describe, expect, it } from 'vitest'
import {
  emptyTenantQuota,
  mergeTenantQuotaHard,
  quantity,
  TENANT_QUOTA_FIELDS,
  tenantQuotaFormFromHard,
  tenantQuotaHard,
  tenantQuotaHelmName,
  tenantQuotaResource,
} from '@/domain/tenant-quota'
import type { KubeResource } from '@/types/api'

describe('tenant quota wizard model', () => {
  it('opens an existing quota with the numbers the platform wrote', () => {
    const form = tenantQuotaFormFromHard({
      'requests.cpu': '8',
      'limits.cpu': '16',
      'requests.memory': '16Gi',
      'limits.memory': '32Gi',
      'requests.nvidia.com/gpu': '2',
      'limits.nvidia.com/gpu': '4',
      'requests.storage': '100Gi',
    })
    expect(form).toEqual({
      requestsCpu: 8,
      limitsCpu: 16,
      requestsMemory: 16,
      limitsMemory: 32,
      requestsGpu: 2,
      limitsGpu: 4,
      requestsStorage: 100,
    })
  })

  it('reads sub-core and sub-GiB quantities without truncating them', () => {
    expect(quantity('500m', 'cpu')).toBe(0.5)
    expect(quantity('1500m', 'cpu')).toBe(1.5)
    expect(quantity('1024Mi', 'memory')).toBe(1)
    expect(quantity('1Ti', 'memory')).toBe(1024)
    expect(quantity('3', 'gpu')).toBe(3)
    expect(quantity('', 'cpu')).toBe(0)
  })

  it('round-trips a quota through the form without changing any value', () => {
    const hard = {
      'requests.cpu': '8',
      'limits.cpu': '16',
      'requests.memory': '16Gi',
      'limits.memory': '32Gi',
      'requests.nvidia.com/gpu': '2',
      'limits.nvidia.com/gpu': '4',
      'requests.storage': '100Gi',
    }
    expect(tenantQuotaHard(tenantQuotaFormFromHard(hard))).toEqual(hard)
  })

  it('keeps hard keys the form does not edit when patching', () => {
    const existing: KubeResource = {
      metadata: { name: 'prod.team-a' },
      spec: { hard: { 'requests.cpu': '4', 'requests.ephemeral-storage': '20Gi', 'limits.cpu': '8' } },
    }
    const merged = mergeTenantQuotaHard(existing, { ...emptyTenantQuota(), requestsCpu: 8, limitsCpu: 16 })
    expect(merged['requests.ephemeral-storage']).toBe('20Gi')
    expect(merged['requests.cpu']).toBe('8')
    expect(merged['limits.cpu']).toBe('16')
    expect(merged['requests.memory']).toBe('0Gi')
  })

  it('builds the create payload the controller reads', () => {
    const resource = tenantQuotaResource('prod', 'team-a', { ...emptyTenantQuota(), requestsCpu: 4, limitsCpu: 8 })
    expect(resource.metadata.name).toBe(tenantQuotaHelmName('prod', 'team-a'))
    expect(resource.metadata.annotations).toEqual({ 'kubecube.io/sync': 'true' })
    expect(resource.spec).toMatchObject({ target: { name: 'team-a', kind: 'Tenant' } })
    expect((resource.spec as Record<string, any>).hard).toMatchObject({ 'requests.cpu': '4', 'limits.cpu': '8' })
  })

  it('names seven editable limits, GPU included', () => {
    expect(TENANT_QUOTA_FIELDS.map((field) => field.field)).toEqual([
      'requestsCpu',
      'limitsCpu',
      'requestsMemory',
      'limitsMemory',
      'requestsGpu',
      'limitsGpu',
      'requestsStorage',
    ])
  })
})
