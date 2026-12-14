import { describe, expect, it } from 'vitest'
import { namespaceLabelSelector, namespaceProject, namespaceTenant, workspaceNamespace } from '@/domain/tenancy'

describe('namespace tenancy labels', () => {
  it('selects namespaces through the ownership labels the platform writes', () => {
    expect(namespaceLabelSelector('tenant-e2e', 'proj-e2e')).toBe(
      'kubecube.io/namespace-tenant=tenant-e2e,kubecube.io/namespace-owner=project-proj-e2e',
    )
    expect(namespaceLabelSelector('tenant-e2e', '')).toBe('kubecube.io/namespace-tenant=tenant-e2e')
    expect(namespaceLabelSelector('', 'proj-e2e')).toBe('kubecube.io/namespace-owner=project-proj-e2e')
    expect(namespaceLabelSelector('', '')).toBe('')
  })

  it('keeps spaces and unowned namespaces but not the tree middle nodes', () => {
    expect(workspaceNamespace({ 'kubecube.io/namespace-level': 'space' })).toBe(true)
    expect(workspaceNamespace({})).toBe(true)
    // The tree's middle nodes are not workspace hosts: workloads are refused
    // there by the member cluster, and resource groups by their own webhook.
    expect(workspaceNamespace({ 'kubecube.io/namespace-level': 'tenant' })).toBe(false)
    expect(workspaceNamespace({ 'kubecube.io/namespace-level': 'project' })).toBe(false)
    expect(workspaceNamespace({ 'kubecube.io/namespace-level': 'sandbox' })).toBe(false)
  })

  it('reads the tenant and project back from the ownership labels', () => {
    expect(namespaceTenant({ 'kubecube.io/namespace-tenant': 'tenant-e2e' })).toBe('tenant-e2e')
    expect(namespaceProject({ 'kubecube.io/namespace-owner': 'project-proj-e2e' })).toBe('proj-e2e')
    expect(namespaceProject({ 'kubecube.io/namespace-owner': 'tenant-tenant-e2e' })).toBe('')
  })
})
