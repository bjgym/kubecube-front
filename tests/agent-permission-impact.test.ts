import { describe, expect, it } from 'vitest'
import { directRequirements, modificationReviewLinks, permissionSample } from '@/domain/agent-permission-impact'
const a = { namespace: 'web', kind: 'Deployment', apiVersion: 'apps/v1', name: 'one', uid: 'new' }
const inventory = [a, { ...a, name: 'two', uid: 'two' }, { ...a, namespace: 'other' }]
const draft = { name: 'grant', namespaces: ['web'], operations: [] }

describe('permission impact and modification review', () => {
  it('limits an open kind filter to the selected namespaces and respects exclusions', () => {
    expect(permissionSample({ ...draft, excludeObjects: [a] }, inventory)).toEqual(['web/Deployment/two'])
    expect(permissionSample({ ...draft, excludeKinds: ['apps/v1/Deployment'] }, inventory)).toEqual([])
    expect(permissionSample({ ...draft, kinds: ['v1/Pod'] }, inventory)).toEqual([])
    expect(permissionSample({ ...draft, objects: [{ ...a, uid: 'old' }] }, inventory)).toEqual([])
    expect(permissionSample(draft, Array(10).fill(a))).toHaveLength(3)
  })
  it('separates direct tools, approval flows and deny rules', () => {
    expect(directRequirements({ ...draft, execution: 'direct', operations: ['apply', 'exec', 'get'] }, ['pod_exec'])).toEqual([
      expect.stringContaining('resource_apply：会话未选'),
      expect.stringContaining('pod_exec：会话已选'),
    ])
    expect(directRequirements({ ...draft, execution: 'direct', operations: ['delete'] })).toEqual([
      expect.stringContaining('resource_delete：逐个核对'),
    ])
    expect(directRequirements({ ...draft, execution: 'change-request', operations: ['apply'] }, [])).toEqual([])
    expect(directRequirements({ ...draft, execution: 'direct', operations: ['exec'], effect: 'Deny' }, [])).toEqual([])
  })
  it('opens the original scope and exact audit request without a write action', () => {
    const target = { ...a, cluster: 'test', resourceVersion: '5' }
    expect(modificationReviewLinks(target, 'mr-1&x')).toEqual({
      workload: '/control/deployments/one/info?cluster=test&namespace=web',
      audit: '/platform/audit?requestId=mr-1%26x',
    })
    expect(modificationReviewLinks({ ...target, kind: 'Other' }, 'mr-2').workload).toBeUndefined()
  })
})
