import type { SessionInput } from '@/api/agent'
import type { AgentPermissionInput } from '@/api/agent'

/**
 * The session and permission inputs the dialogs must collect.
 *
 * `SessionInput` carries an owning client and a sandbox TTL; `AgentPermissionInput`
 * carries an effect (Allow or Deny), a TTL and a narrowed kind list. The API
 * layers implement all of them and the dialogs asked for a name, a mode, a
 * namespace list and a kind list -- so a Deny grant, a bounded authorisation and
 * a session with an expiry could not be created from the console at all.
 */

/** The modes a session can run in, with the words the console shows. */
export const SESSION_MODES: Array<{ value: SessionInput['mode']; label: string; hint: string }> = [
  { value: 'readonly', label: '只读', hint: '会话可以查询对象，不能写入' },
  { value: 'sandbox', label: '沙箱', hint: '会话可以在沙箱内写入，产出走变更单' },
]

/** The durations the TTL fields offer, as the duration strings the API takes. */
export const TTL_OPTIONS = [
  { value: '', label: '不限制' },
  { value: '30m', label: '30 分钟' },
  { value: '2h', label: '2 小时' },
  { value: '8h', label: '8 小时' },
  { value: '24h', label: '24 小时' },
  { value: '168h', label: '7 天' },
] as const

/** Kubernetes-style duration, the shape the API and the controller read. */
export function validTtl(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  return /^(\d+m|\d+h|\d+s|\d+)$/.test(trimmed)
}

/** Explains why a TTL is refused, or null. */
export function ttlProblem(value: string, field = '有效期'): string | null {
  if (validTtl(value)) return null
  return `${field}请写成 30m、8h、24h 这样的时长，或留空表示不限制`
}

/** The session input a dialog describes. */
export function sessionInput(form: { name: string; mode: SessionInput['mode']; client?: string; ttl?: string }): SessionInput | null {
  const name = form.name.trim()
  if (!name) return null
  if (!validTtl(form.ttl || '')) return null
  return {
    name,
    mode: form.mode,
    ...(form.client?.trim() ? { client: form.client.trim() } : {}),
    ...(form.ttl?.trim() ? { ttl: form.ttl.trim() } : {}),
  }
}

/** Why a session form cannot be submitted, or null. */
export function sessionProblem(form: { name: string; mode: SessionInput['mode']; client?: string; ttl?: string }): string | null {
  if (!form.name.trim()) return '请填写会话名称'
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(form.name.trim())) return '会话名称请使用小写字母、数字或中划线'
  return ttlProblem(form.ttl || '')
}

/** The two effects an authorisation can carry. */
export const PERMISSION_EFFECTS: Array<{ value: AgentPermissionInput['effect']; label: string; hint: string }> = [
  { value: 'Allow', label: '允许', hint: '会话可以操作命中的对象' },
  { value: 'Deny', label: '拒绝', hint: '会话即使命中其它允许规则也不能操作这些对象' },
]

/**
 * Why an authorisation cannot be submitted, or null.
 *
 * A Deny rule that names no object is a blanket denial; it is expressible in the
 * model but it is almost never what an operator means, and the console asks
 * whether they meant it rather than silently denying a whole namespace.
 */
export function permissionProblem(input: Pick<AgentPermissionInput, 'name' | 'namespaces' | 'kinds' | 'effect' | 'ttl'>): string | null {
  if (!input.name.trim()) return '请填写授权名称'
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(input.name.trim())) return '授权名称请使用小写字母、数字或中划线'
  if (!input.namespaces.length) return '请至少选择一个命名空间'
  return ttlProblem(input.ttl || '')
}

/** The confirmation a Deny rule asks for before it is submitted. */
export function denyConfirmation(input: Pick<AgentPermissionInput, 'namespaces' | 'kinds'>): string {
  const scope = input.kinds?.length ? input.kinds.join('、') : '全部类型'
  return `拒绝规则会让会话无法操作 ${input.namespaces.join('、')} 下的${scope}；确定创建吗？`
}

/**
 * The parsed kind list a comma-separated field describes.
 *
 * An empty list means "every namespaced kind", which is what the API reads when
 * `kinds` is absent -- so the field has to be omitted, not sent as `['']`.
 */
export function parseKinds(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}
