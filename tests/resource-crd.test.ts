import { describe, it, expect } from 'vitest'
import { checkCrd, checkInstance, crdError, preferredVersion, instanceDefinition, instancePath, requiredFields } from '@/domain/crd-editor'
const definition = {
  apiVersion: 'apiextensions.k8s.io/v1',
  kind: 'CustomResourceDefinition',
  metadata: { name: 'widgets.example.net', uid: 'one', resourceVersion: '1' },
  spec: {
    group: 'example.net',
    names: { plural: 'widgets', kind: 'Widget' },
    scope: 'Namespaced',
    versions: [
      { name: 'v1alpha1', served: false, storage: true },
      {
        name: 'v1',
        served: true,
        schema: { openAPIV3Schema: { required: ['spec'], properties: { spec: { required: ['title', 'count'] } } } },
      },
    ],
  },
}
describe('CRD definition and instance routing', () => {
  it('routes only served versions, including a disabled storage version', () => {
    expect(instanceDefinition(definition, 'v1alpha1')).toBeNull()
    expect(preferredVersion(definition)).toBe('v1')
    expect(instancePath(checkCrd(definition), 'v1')).toBe('/control/crd/Namespaced/widgets.example.net/v1')
    expect(instancePath({ ...definition, spec: { ...definition.spec, scope: 'Cluster' } }, 'v1')).toContain('/Cluster/')
    expect(() => instancePath(definition, 'v2')).toThrow(/服务/)
    expect(requiredFields(definition, 'v1')).toEqual(['spec', 'spec.title', 'spec.count'])
  })
  it('validates names, storage version, and the edited resource identity', () => {
    expect(() => checkCrd({ ...definition, metadata: { name: 'other' } })).toThrow(/metadata.name/)
    expect(() => checkCrd({ ...definition, spec: { ...definition.spec, versions: [] } })).toThrow()
    expect(() => checkCrd({ ...definition, metadata: { ...definition.metadata, uid: 'second' } }, definition)).toThrow(/版本/)
  })
  it('retains the original name, namespace, version and uid on edit', () => {
    const def = instanceDefinition(definition, 'v1')!
    const row = {
      apiVersion: 'example.net/v1',
      kind: 'Widget',
      metadata: { name: 'widget', namespace: 'alpha', resourceVersion: '1', uid: '1' },
    }
    for (const edit of [{ name: 'renamed' }, { namespace: 'other' }, { uid: '2' }, { resourceVersion: '2' }])
      expect(() => checkInstance({ ...row, metadata: { ...row.metadata, ...edit } }, def, row)).toThrow()
    expect(() => checkInstance(row, { ...def, namespaced: false })).toThrow(/集群范围/)
    expect(checkInstance(row, def)).toEqual(row)
    expect(crdError({ response: { status: 409 } })).toContain('草稿已保留')
    expect(crdError({ status: 409 })).toContain('版本冲突')
  })
})
