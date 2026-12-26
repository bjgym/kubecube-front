import { expect, it } from 'vitest'
import { widePolicySummary } from '@/plugins/netmgmt/domain/policy-reader'
it('distinguishes isolation from an unrestricted direction and a restricted port', () => {
  expect(widePolicySummary({ spec: { podSelector: {}, policyTypes: ['Ingress'], ingress: [] } })).toEqual([
    '当前空间全部 Pod',
    '入站无允许规则',
  ])
  expect(widePolicySummary({ spec: { podSelector: {}, policyTypes: ['Ingress'], ingress: [{}] } })).toContain('入站 · 所有来源，全部端口')
  expect(
    widePolicySummary({
      spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Egress'], egress: [{ ports: [{ port: 443 }] }] },
    }),
  ).toEqual(['出站 · 所有目标'])
})
