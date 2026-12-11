import { describe, expect, it } from 'vitest'
import {
  NAMESPACE_CREATED_ANNOTATION,
  NAMESPACE_DELETED_ANNOTATION,
  deletionNoticedAt,
  hasBuiltNamespace,
  declaredNamespaceOf,
  namespaceHealthOf,
  rebuildPatch,
} from '@/plugins/platform-org/namespace-health'

function tenant(annotations?: Record<string, string>): unknown {
  return { apiVersion: 'tenant.kubecube.io/v1', kind: 'Tenant', metadata: { name: 'digital-retail', annotations } }
}

describe('namespaceHealthOf', () => {
  it('reports a tenant whose namespace was found missing as missing', () => {
    const resource = tenant({
      [NAMESPACE_CREATED_ANNOTATION]: '2026-12-01T00:00:00Z',
      [NAMESPACE_DELETED_ANNOTATION]: '2026-12-10T02:00:00Z',
    })
    expect(namespaceHealthOf(resource)).toBe('missing')
  })

  it('reports a tenant with no annotations as present, because a fresh tenant is not a problem', () => {
    expect(namespaceHealthOf(tenant())).toBe('present')
  })

  it('reports a tenant whose namespace was built and is there as present', () => {
    expect(namespaceHealthOf(tenant({ [NAMESPACE_CREATED_ANNOTATION]: '2026-12-01T00:00:00Z' }))).toBe('present')
  })

  it('treats an empty deleted value as no loss, since an empty marker says nothing', () => {
    expect(namespaceHealthOf(tenant({ [NAMESPACE_DELETED_ANNOTATION]: '' }))).toBe('present')
  })

  it('survives an object with no metadata at all', () => {
    expect(namespaceHealthOf({})).toBe('present')
    expect(namespaceHealthOf(null)).toBe('present')
    expect(namespaceHealthOf('a string')).toBe('present')
  })
})

describe('deletionNoticedAt', () => {
  it('returns the recorded time', () => {
    expect(deletionNoticedAt(tenant({ [NAMESPACE_DELETED_ANNOTATION]: '2026-12-10T02:00:00Z' }))).toBe('2026-12-10T02:00:00Z')
  })

  it('returns an empty string when nothing was recorded', () => {
    expect(deletionNoticedAt(tenant())).toBe('')
  })
})

describe('hasBuiltNamespace', () => {
  it('is true once the platform recorded a build', () => {
    expect(hasBuiltNamespace(tenant({ [NAMESPACE_CREATED_ANNOTATION]: '2026-12-01T00:00:00Z' }))).toBe(true)
  })

  it('is false for a tenant the platform has not built yet', () => {
    expect(hasBuiltNamespace(tenant())).toBe(false)
  })
})

describe('rebuildPatch', () => {
  it('removes both records with explicit nulls, which is how merge patch spells a removal', () => {
    expect(rebuildPatch()).toEqual({
      metadata: {
        annotations: {
          [NAMESPACE_DELETED_ANNOTATION]: null,
          [NAMESPACE_CREATED_ANNOTATION]: null,
        },
      },
    })
  })

  // Clearing only the deleted marker was the console's first shape, and it did not
  // work on a live cluster: the controller reads the build record as the same
  // wait, rebuilds nothing, and writes the deleted marker straight back.
  it('clears the build record too, or the controller keeps waiting on a decision already made', () => {
    const patch = rebuildPatch()
    expect(Object.keys(patch.metadata.annotations).sort()).toEqual([NAMESPACE_CREATED_ANNOTATION, NAMESPACE_DELETED_ANNOTATION].sort())
    for (const value of Object.values(patch.metadata.annotations)) expect(value).toBeNull()
  })
})

describe("namespaceHealthOf with the cluster's namespace list", () => {
  function tenantWithNamespace(specNamespace: string, annotations?: Record<string, string>): unknown {
    return {
      apiVersion: 'tenant.kubecube.io/v1',
      kind: 'Tenant',
      metadata: { name: 'digital-retail', annotations },
      spec: { namespace: specNamespace },
    }
  }

  it('reports a built namespace that is gone from the cluster list as missing, even with no marker', () => {
    const resource = tenantWithNamespace('kubecube-tenant-digital-retail', {
      [NAMESPACE_CREATED_ANNOTATION]: '2026-12-01T00:00:00Z',
    })
    expect(namespaceHealthOf(resource, new Set(['kube-system', 'shop-staging']))).toBe('missing')
  })

  it('reports the namespace as present when the cluster list holds it', () => {
    const resource = tenantWithNamespace('kubecube-tenant-digital-retail', {
      [NAMESPACE_CREATED_ANNOTATION]: '2026-12-01T00:00:00Z',
    })
    expect(namespaceHealthOf(resource, new Set(['kubecube-tenant-digital-retail']))).toBe('present')
  })

  it('does not call a fresh tenant a loss: it has no build record, so its absence from the list means nothing yet', () => {
    expect(namespaceHealthOf(tenantWithNamespace('kubecube-tenant-digital-retail'), new Set(['kube-system']))).toBe('present')
  })

  it('still reports the marker without any cluster list at all', () => {
    const resource = tenant({ [NAMESPACE_DELETED_ANNOTATION]: '2026-12-10T02:00:00Z' })
    expect(namespaceHealthOf(resource)).toBe('missing')
  })
})

describe('declaredNamespaceOf', () => {
  it("reads spec.namespace, which is what the console's own column shows", () => {
    expect(declaredNamespaceOf({ kind: 'Tenant', metadata: { name: 't1' }, spec: { namespace: 'kubecube-tenant-t1' } })).toBe(
      'kubecube-tenant-t1',
    )
  })

  it("falls back to the kind's prefix for an object created before spec.namespace was filled in", () => {
    expect(declaredNamespaceOf({ kind: 'Tenant', metadata: { name: 't1' }, spec: {} })).toBe('kubecube-tenant-t1')
    expect(declaredNamespaceOf({ kind: 'Project', metadata: { name: 'p1' }, spec: {} })).toBe('kubecube-project-p1')
  })

  it('returns an empty string when there is nothing to go on', () => {
    expect(declaredNamespaceOf({})).toBe('')
    expect(declaredNamespaceOf(null)).toBe('')
  })
})
