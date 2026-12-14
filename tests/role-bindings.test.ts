import { describe, expect, it } from 'vitest'
import { bindingRole, bindingSubjects, roleDeletable, subjectSummary, subjectsOfRole } from '@/domain/role-bindings'
import type { KubeResource } from '@/types/api'

const binding = (name: string, role: string, subjects: Array<{ kind: string; name: string }>, namespace = 'online-shop'): KubeResource =>
  ({ metadata: { name, namespace }, roleRef: { name: role }, subjects }) as unknown as KubeResource

const bindings = [
  binding('rb-1', 'project-admin', [
    { kind: 'User', name: 'alice' },
    { kind: 'User', name: 'bob' },
  ]),
  binding('rb-2', 'project-admin', [{ kind: 'ServiceAccount', name: 'ci-bot' }], 'other'),
  binding('rb-3', 'tenant-admin', [{ kind: 'User', name: 'carol' }]),
]

describe('binding subjects', () => {
  it('reads the role a binding references', () => {
    expect(bindingRole(bindings[0]!)).toBe('project-admin')
    expect(bindingRole({ metadata: { name: 'x' } } as KubeResource)).toBe('')
  })

  it('flattens every subject with the binding it came from', () => {
    const subjects = bindingSubjects(bindings)
    expect(subjects).toHaveLength(4)
    expect(subjects[0]).toMatchObject({ kind: 'User', name: 'alice', binding: 'rb-1', role: 'project-admin' })
  })

  it('names the subjects of one role across every binding', () => {
    const subjects = subjectsOfRole(bindings, 'project-admin')
    // Sorted by kind then name, so the ServiceAccount comes before the Users;
    // the table groups them the same way.
    expect(subjects.map((subject) => subject.name)).toEqual(['ci-bot', 'alice', 'bob'])
    expect(subjectsOfRole(bindings, 'tenant-admin')).toHaveLength(1)
    expect(subjectsOfRole(bindings, 'nobody')).toEqual([])
    expect(subjectsOfRole(bindings, '')).toEqual([])
  })

  it('summarises the count and the kinds for the header', () => {
    expect(subjectSummary([])).toContain('还没有')
    expect(subjectSummary(subjectsOfRole(bindings, 'project-admin'))).toBe('3 个绑定主体（ServiceAccount、User）')
  })
})

describe('deleting a role', () => {
  it('refuses a built-in role and one still in use', () => {
    expect(roleDeletable(0, true).allowed).toBe(false)
    expect(roleDeletable(0, true).reason).toContain('内置')
    expect(roleDeletable(2, false).allowed).toBe(false)
    expect(roleDeletable(2, false).reason).toContain('2 个绑定主体')
    expect(roleDeletable(0, false).allowed).toBe(true)
  })
})
