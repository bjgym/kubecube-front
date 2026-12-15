import { describe, expect, it } from 'vitest'
import { projectCreateResource } from '@/plugins/platform-org/tenant-project'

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
