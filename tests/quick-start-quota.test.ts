import { describe, expect, it } from 'vitest'
import {
  QUICK_START_QUOTA_DEFAULTS,
  quickStartQuotaHard,
  quickStartQuotaProblem,
  quickStartQuotaResource,
} from '@/domain/quick-start-quota'

describe('quick start quota', () => {
  it('writes the request and the limit for every resource', () => {
    const hard = quickStartQuotaHard({ cpu: 2, memory: 4, storage: 20 })
    expect(hard['requests.cpu']).toBe('2')
    expect(hard['limits.cpu']).toBe('2')
    expect(hard['requests.memory']).toBe('4Gi')
    expect(hard['limits.memory']).toBe('4Gi')
    expect(hard['requests.storage']).toBe('20Gi')
  })

  it('leaves a GPU out of the quota when the space asks for none', () => {
    expect(quickStartQuotaHard({ cpu: 1, memory: 2, storage: 10, gpu: 0 })).not.toHaveProperty('requests.nvidia.com/gpu')
    expect(quickStartQuotaHard({ cpu: 1, memory: 2, storage: 10, gpu: 2 })).toMatchObject({
      'requests.nvidia.com/gpu': '2',
      'limits.nvidia.com/gpu': '2',
    })
  })

  it('writes the labels every reader resolves the quota by', () => {
    const resource = quickStartQuotaResource({
      name: 'pivot-cluster.digital-retail',
      namespace: 'online-shop',
      cluster: 'pivot-cluster',
      tenant: 'digital-retail',
      project: 'online-business',
      form: { cpu: 1, memory: 2, storage: 10 },
    })
    expect((resource.metadata as Record<string, any>).labels['kubecube.io/quota']).toBe('pivot-cluster.digital-retail')
    expect((resource.spec as Record<string, any>).hard['limits.cpu']).toBe('1')
  })

  it('refuses a space with no CPU or memory', () => {
    expect(quickStartQuotaProblem({ cpu: 0, memory: 2, storage: 10 })).toContain('CPU')
    expect(quickStartQuotaProblem({ cpu: 1, memory: 0, storage: 10 })).toContain('内存')
    expect(quickStartQuotaProblem({ cpu: 1, memory: 2, storage: 10, gpu: -1 })).toContain('GPU')
    expect(quickStartQuotaProblem(QUICK_START_QUOTA_DEFAULTS)).toBeNull()
  })
})
