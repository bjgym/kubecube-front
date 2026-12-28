import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

/**
 * The subjects bound to a role.
 *
 * The role page states how many subjects a role has ("N 个绑定主体") and then
 * never names one: an operator checking whether a role is safe to edit or delete
 * has to go to the member page and cross-reference by hand. The bindings are
 * RoleBinding objects the platform materialized, and the Vue page listed them
 * under the role.
 */

export interface RoleBindingSubject {
  /** `User`, `Group`, or `ServiceAccount`. */
  kind: string
  name: string
  /** The binding object that carries this subject. */
  binding: string
  /** The namespace the binding lives in, when it is namespaced. */
  namespace: string
  role: string
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/** The role a RoleBinding or ClusterRoleBinding references. */
export function bindingRole(binding: KubeResource): string {
  const ref = record(binding.roleRef)
  return String(ref.name || '')
}

/** Every subject a binding carries, as flat rows. */
export function bindingSubjects(bindings: KubeResource[]): RoleBindingSubject[] {
  return bindings.flatMap((binding) =>
    (Array.isArray(binding.subjects) ? binding.subjects : []).map((subject: unknown) => {
      const entry = record(subject)
      return {
        kind: String(entry.kind || 'User'),
        name: String(entry.name || ''),
        binding: binding.metadata.name,
        namespace: String(binding.metadata.namespace || ''),
        role: bindingRole(binding),
      }
    }),
  )
}

/** The subjects bound to one role, sorted by kind then name. */
export function subjectsOfRole(bindings: KubeResource[], role: string): RoleBindingSubject[] {
  if (!role) return []
  return bindingSubjects(bindings)
    .filter((subject) => subject.role === role)
    .sort((left, right) => (left.kind === right.kind ? left.name.localeCompare(right.name) : left.kind.localeCompare(right.kind)))
}

/**
 * Whether a role can be deleted.
 *
 * A role still bound to anybody is refused: deleting it would leave the bindings
 * pointing at a name that no longer resolves, and every subject keeps appearing
 * to hold permissions the platform can no longer describe.
 */
export function roleDeletable(subjectCount: number, builtIn: boolean): { allowed: boolean; reason: string } {
  if (builtIn) return { allowed: false, reason: msg('内置角色由平台维护，不能删除') }
  if (subjectCount > 0) return { allowed: false, reason: msg('仍有 {{0}} 个绑定主体在使用该角色，解除绑定后才能删除', subjectCount) }
  return { allowed: true, reason: '' }
}

/** The line a role's detail header shows about its subjects. */
export function subjectSummary(subjects: RoleBindingSubject[]): string {
  if (!subjects.length) return msg('还没有绑定主体')
  const kinds = [...new Set(subjects.map((subject) => subject.kind))]
  return msg('{{0}} 个绑定主体（{{1}}）', subjects.length, kinds.join(msg('、')))
}
