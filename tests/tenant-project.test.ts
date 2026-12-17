import { describe, expect, it } from 'vitest'
import { projectCreateResource, projectsForTenant } from '@/plugins/platform-org/tenant-project'
import type { KubeResource } from '@/types/api'

describe('projectCreateResource', () => {
  it('omits an empty description instead of sending the invalid empty string', () => {
    const project = projectCreateResource({ name: 'gym', tenant: 'retail', displayName: 'Gym', description: '' })
    expect(project.spec).toEqual({ displayName: 'Gym' })
    expect(project.metadata).toEqual({ name: 'gym', labels: { 'kubecube.io/tenant': 'retail' } })
  })

  it('trims and keeps a provided description', () => {
    const project = projectCreateResource({
      name: ' gym ',
      tenant: ' retail ',
      displayName: ' Gym ',
      description: '  a workspace  ',
    })
    expect(project.metadata).toEqual({ name: 'gym', labels: { 'kubecube.io/tenant': 'retail' } })
    expect(project.spec).toEqual({ displayName: 'Gym', description: 'a workspace' })
  })

  it('omits whitespace-only descriptions', () => {
    const project = projectCreateResource({ name: 'gym', tenant: 'retail', displayName: 'Gym', description: '   ' })
    expect(project.spec).toEqual({ displayName: 'Gym' })
  })
})

describe('projectsForTenant', () => {
  const project = (name: string, tenant: string): KubeResource => ({
    metadata: { name, labels: { 'kubecube.io/tenant': tenant } },
    spec: { displayName: name },
  })

  it('treats an empty tenant as 全部租户 instead of falling back to the first tenant', () => {
    const projects = [project('shop', 'retail'), project('data', 'data-ai')]
    expect(projectsForTenant(projects, '').map((item) => item.metadata.name)).toEqual(['shop', 'data'])
    expect(projectsForTenant(projects, 'data-ai').map((item) => item.metadata.name)).toEqual(['data'])
  })
})
