import { describe, expect, it } from 'vitest'
import { instanceContext, instanceNamespace } from '@/domain/crd-instance'
import type { KubeResource } from '@/types/api'

function resource(metadata: Record<string, unknown>): KubeResource {
  return { metadata: metadata as KubeResource['metadata'] }
}

describe('CRD instance namespace', () => {
  it('uses the namespace the document names, not the scope', () => {
    expect(instanceNamespace(resource({ name: 'widget', namespace: 'team-b' }), true, { namespace: 'team-a' })).toBe('team-b')
  })

  it('falls back to the selected namespace when the document names none', () => {
    expect(instanceNamespace(resource({ name: 'widget' }), true, { namespace: 'team-a' })).toBe('team-a')
    expect(instanceNamespace(resource({ name: 'widget', namespace: '   ' }), true, { namespace: 'team-a' })).toBe('team-a')
  })

  it('ignores the namespace for a cluster-scoped definition', () => {
    expect(instanceNamespace(resource({ name: 'widget', namespace: 'team-b' }), false, { namespace: 'team-a' })).toBeUndefined()
  })

  it('builds the context the API call acts on', () => {
    expect(instanceContext('prod', 'team-b', 'widget')).toEqual({ cluster: 'prod', namespace: 'team-b', name: 'widget' })
    expect(instanceContext('prod', undefined)).toEqual({ cluster: 'prod', namespace: '', name: undefined })
  })
})
