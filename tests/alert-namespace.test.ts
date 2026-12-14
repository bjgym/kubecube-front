import { describe, expect, it } from 'vitest'
import { alertNamespace, alertNamespaceHint, PLATFORM_MONITORING_NAMESPACE, projectNamespaceOf } from '@/domain/alert-namespace'
import type { KubeResource } from '@/types/api'

describe('alert namespace', () => {
  it('reads the platform side from the monitoring namespace', () => {
    expect(alertNamespace({ platform: true, projectNamespace: 'tenant-a', namespace: 'online-shop' })).toBe(PLATFORM_MONITORING_NAMESPACE)
  })

  it('prefers the project namespace over the selected space', () => {
    expect(alertNamespace({ platform: false, projectNamespace: 'project-ns', namespace: 'online-shop' })).toBe('project-ns')
  })

  it('falls back to the space when the project carries no namespace', () => {
    expect(alertNamespace({ platform: false, projectNamespace: '', namespace: 'online-shop' })).toBe('online-shop')
    expect(alertNamespace({ platform: false, projectNamespace: '   ', namespace: 'online-shop' })).toBe('online-shop')
  })
})

describe('project namespace', () => {
  it('reads spec.namespace and falls back to status.namespace', () => {
    expect(projectNamespaceOf({ metadata: { name: 'p' }, spec: { namespace: 'project-a' } } as KubeResource)).toBe('project-a')
    expect(projectNamespaceOf({ metadata: { name: 'p' }, status: { namespace: ' project-b ' } } as KubeResource)).toBe('project-b')
  })

  it('returns nothing when the project does not carry one', () => {
    expect(projectNamespaceOf(undefined)).toBe('')
    expect(projectNamespaceOf({ metadata: { name: 'p' }, spec: {} } as KubeResource)).toBe('')
  })
})

describe('alert namespace hint', () => {
  it('says which namespace the list read and why it is shared', () => {
    expect(alertNamespaceHint('kubecube-monitoring', true)).toContain('kubecube-monitoring')
    expect(alertNamespaceHint('project-a', false)).toContain('同一项目下的所有空间共享')
  })
})
