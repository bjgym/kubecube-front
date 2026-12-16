import type { AgentMemberRef } from '@/types/agent'

/**
 * The member actions of a resource group.
 *
 * Declaring a member is the group's core action -- it puts an existing object
 * into the group by labelling it -- and releasing one takes it out. Both APIs
 * shipped in `api/agent.ts` with no caller: the React group page could list who
 * was in a group and had no way to add or remove anybody. The Vue dialog at
 * `components/agent/DeclareMemberDialog.vue` was the surface that used them.
 */

/** The API versions and kinds the dialog offers as first choices. */
export const MEMBER_API_VERSIONS = ['apps/v1', 'v1', 'batch/v1', 'networking.k8s.io/v1'] as const
export const MEMBER_KINDS = ['Deployment', 'StatefulSet', 'ConfigMap', 'Service'] as const

export const DECLARE_MEMBER_HINT =
  '添加只会给已存在的对象打上本组标签，不会创建新对象；它的下级对象会自动加入。一个对象最多属于一个资源组。'

/** What "对象" means when the dialog asks for a name. */
export const MEMBER_OBJECT_EXPLANATION =
  '对象是集群里已经存在的 Kubernetes 资源（如 Deployment、StatefulSet、ConfigMap、Service）。这里填它在资源组所在命名空间里的名称，例如 Deployment 下的 web；不会新建对象，也不是镜像名或应用名。'

/** The API version that belongs to each kind the dialog offers. */
export const MEMBER_API_VERSION_BY_KIND: Record<string, string> = {
  Deployment: 'apps/v1',
  StatefulSet: 'apps/v1',
  ConfigMap: 'v1',
  Service: 'v1',
}

/** The RBAC resource and subresource the declaration endpoint authorizes. */
export const DECLARE_MEMBER_RESOURCE = 'resourcegroups'
export const DECLARE_MEMBER_SUBRESOURCE = 'members'
export const DECLARE_MEMBER_PERMISSION = `${DECLARE_MEMBER_RESOURCE}/${DECLARE_MEMBER_SUBRESOURCE}`

/** Why a declaration is unavailable even though the group itself is observed. */
export function memberDeclarationDenied(namespace: string): string {
  return `当前账号没有在命名空间 ${namespace || '—'} 添加资源组成员的权限（${DECLARE_MEMBER_PERMISSION}）。请联系平台管理员或该空间的管理员授予权限。`
}

/** Kubernetes object names are DNS subdomain names: lowercase, digits, `-` and `.`. */
export function validateMemberName(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return '请输入对象名称'
  if (trimmed.length > 253) return '对象名称不能超过 253 个字符'
  if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(trimmed)) return '对象名称只能包含小写字母、数字、- 和 .，并以字母或数字开头结尾'
  return null
}

/** The member a form describes, or null when it is not yet complete. */
export function memberFromForm(form: { apiVersion: string; kind: string; name: string }): AgentMemberRef | null {
  if (validateMemberName(form.name)) return null
  if (!form.apiVersion.trim() || !form.kind.trim()) return null
  return { apiVersion: form.apiVersion.trim(), kind: form.kind.trim(), name: form.name.trim() }
}

/**
 * Whether an object may be released.
 *
 * A derived member was never declared by a person -- it is in the group because
 * its owner is -- so releasing it would be undone by the owner chain on the next
 * reconcile. Only a declared member can be released, and the row says why.
 */
export function canRelease(memberClass: 'declared' | 'derived'): boolean {
  return memberClass === 'declared'
}

/** The message a release asks before it proceeds. */
export function releaseMessage(kind: string, name: string): string {
  return `移除后将去掉 ${kind}/${name} 的本组标签，对象本身不会被删除。确定继续吗？`
}
