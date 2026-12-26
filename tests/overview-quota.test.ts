import { expect, it } from 'vitest'
import { overviewQuota } from '@/domain/overview-quota'
const quotas = ['a', 'b'].map((cluster, i) => ({
  metadata: { name: cluster, labels: { 'kubecube.io/tenant': 't', 'kubecube.io/cluster': cluster } },
  spec: { hard: { 'requests.cpu': String(10 + i) } },
}))
it('never borrows another cluster limit or turns missing usage into zero', () => {
  expect(overviewQuota(quotas, 't', 'b')).toContain('b · CPU 未知 / 11')
  expect(overviewQuota(quotas, 't', 'c')).toContain('未找到')
  expect(overviewQuota(quotas, 't', 'b', true)).toContain('读取失败')
  expect(overviewQuota(quotas, 't', '')).toContain('请选择集群')
  expect(overviewQuota([...quotas, ...quotas], 't', 'a')).toContain('多份')
})
