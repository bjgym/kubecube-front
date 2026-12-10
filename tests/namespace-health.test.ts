import { describe, expect, it } from 'vitest'
import {
  NAMESPACE_CREATED_ANNOTATION,
  NAMESPACE_DELETED_ANNOTATION,
  deletionNoticedAt,
  hasBuiltNamespace,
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
  it('removes the marker with an explicit null, which is how merge patch spells a removal', () => {
    expect(rebuildPatch()).toEqual({ metadata: { annotations: { [NAMESPACE_DELETED_ANNOTATION]: null } } })
  })

  it('does not touch the build record, so a second loss is still recognisable', () => {
    const patch = rebuildPatch()
    expect(Object.keys(patch.metadata.annotations)).toEqual([NAMESPACE_DELETED_ANNOTATION])
    expect(Object.values(patch.metadata.annotations)[0]).toBeNull()
  })
})
