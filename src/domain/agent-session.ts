import { msg } from '@/shell/i18n/messages'
import type { SessionInput } from '@/api/agent'
import type { AgentPermissionInput } from '@/api/agent'
import type { AgentSession } from '@/types/agent'
import type { AgentSessionUnified } from '@/types/agent-session-unified'
import { agentReadTools } from '@/types/agent'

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
  {
    value: 'readonly',
    get label() {
      return msg('读取与申请')
    },
    get hint() {
      return msg('会话可以读取对象、事件和日志，可提交权限申请或变更单，不能直接写入')
    },
  },
  {
    value: 'sandbox',
    get label() {
      return msg('沙箱')
    },
    get hint() {
      return msg('会话可以在沙箱内写入，产出走变更单')
    },
  },
]

/**
 * The console word for one session mode.
 *
 * A restricted workspace offers the readonly mode without its proposal and
 * approval paths, so the mode keeps the narrower 只读 word there.
 */
export function sessionModeLabel(mode: string | undefined, restricted = false): string {
  if (mode === 'sandbox') return msg('沙箱')
  if (mode === 'readonly' || !mode) return restricted ? msg('只读') : msg('读取与申请')
  return mode
}

/** The lifecycle phases a session row can carry. */
export const SESSION_PHASE_LABELS: Record<string, string> = {
  get Ready() {
    return msg('就绪')
  },
  get Pending() {
    return msg('等待中')
  },
  get Expired() {
    return msg('已过期')
  },
  get Revoked() {
    return msg('已撤销')
  },
}

export function sessionPhaseLabel(phase: string | undefined): string {
  return (phase && SESSION_PHASE_LABELS[phase]) || phase || msg('等待中')
}

/**
 * The modes one workspace offers.
 *
 * A namespace-grain workspace has no sandbox namespace and no member-side write
 * webhook, so its session dialog offers readonly only; a group defaulting to
 * sandbox appears there only as a value the caller has to override.
 */
export function sessionModesFor(restricted = false): Array<{ value: SessionInput['mode']; label: string; hint: string }> {
  if (!restricted) return [...SESSION_MODES]
  return SESSION_MODES.filter((mode) => mode.value === 'readonly').map((mode) => ({
    ...mode,
    label: sessionModeLabel(mode.value, true),
    hint: msg('受限工作空间只能读取对象、事件和日志，不能直接写入，也不提供申请与审批'),
  }))
}

/** The durations the TTL fields offer, as the duration strings the API takes. */
export const TTL_OPTIONS = [
  {
    value: '',
    get label() {
      return msg('不限制')
    },
  },
  {
    value: '30m',
    get label() {
      return msg('30 分钟')
    },
  },
  {
    value: '2h',
    get label() {
      return msg('2 小时')
    },
  },
  {
    value: '8h',
    get label() {
      return msg('8 小时')
    },
  },
  {
    value: '24h',
    get label() {
      return msg('24 小时')
    },
  },
  {
    value: '168h',
    get label() {
      return msg('7 天')
    },
  },
] as const

/** AgentSession sandbox lifetime is capped at 24 hours by the human API. */
export const SESSION_TTL_OPTIONS = TTL_OPTIONS.filter((option) => ['', '30m', '2h', '8h', '24h'].includes(option.value))

/** An explicit zero is permanent only for the session itself. Omission uses the platform default. */
export const PERMANENT_SESSION_TTL = '0s'

export function sessionTtlLabel(ttl?: string) {
  return ttl === PERMANENT_SESSION_TTL ? msg('永久') : ttl || msg('平台默认')
}

/** A group limit added after creation can shorten a permanent session. */
export function sessionLifetime(session: AgentSession | AgentSessionUnified) {
  const permanent = session.status?.conditions?.find((condition) => condition.type === 'Permanent')
  if (session.spec.ttl === PERMANENT_SESSION_TTL) {
    if (permanent?.status === 'False') return { label: msg('资源组限制'), expiresAt: session.status?.expiresAt }
    return { label: msg('永久'), expiresAt: undefined }
  }
  return { label: sessionTtlLabel(session.spec.ttl), expiresAt: permanent?.status === 'True' ? undefined : session.status?.expiresAt }
}

export function durationSeconds(text: string) {
  const normalized = text.trim()
  if (/^\d+$/.test(normalized)) return Number(normalized)
  const parts = normalized.match(/\d+(?:\.\d+)?[hms]/g)
  if (!parts || parts.join('') !== normalized) return Infinity
  return parts.reduce((sum, v) => sum + Number(v.slice(0, -1)) * (v.endsWith('h') ? 3600 : v.endsWith('m') ? 60 : 1), 0)
}

export function sessionTtlOptions(groupLimit?: string, allowPermanent = true) {
  const limit = groupLimit ? durationSeconds(groupLimit) : 0
  const options = SESSION_TTL_OPTIONS.filter(({ value }) => !value || !limit || durationSeconds(value) <= limit).map(
    ({ value, label }) => ({
      value: String(value),
      label: value ? label : msg('采用平台默认值'),
    }),
  )
  if (groupLimit && limit > 0 && limit <= 86400 && !options.some((item) => item.value === groupLimit)) {
    options.push({ value: groupLimit, label: groupLimit + msg('（组上限）') })
  }
  if (allowPermanent && !limit) options.push({ value: PERMANENT_SESSION_TTL, label: sessionTtlLabel(PERMANENT_SESSION_TTL) })
  return options
}

export function sessionTtlProblem(ttl: string, groupLimit?: string): string | null {
  if (!ttl) return null
  const limit = groupLimit ? durationSeconds(groupLimit) : 0
  if (ttl === PERMANENT_SESSION_TTL) return limit ? msg('资源组设有会话有效期上限，请重新选择') : null
  const seconds = durationSeconds(ttl)
  if (seconds <= 0 || seconds > 86400) return msg('限时会话的有效期应大于 0，最长 24 小时')
  if (limit && seconds > limit) return msg('有效期超过资源组上限，请重新选择')
  return null
}

/** Kubernetes-style duration, the shape the API and the controller read. */
export function validTtl(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  return /^(\d+m|\d+h|\d+s|\d+)$/.test(trimmed)
}

/** Explains why a TTL is refused, or null. */
export function ttlProblem(value: string, field = msg('有效期')): string | null {
  if (validTtl(value)) return null
  return msg('{{0}}请写成 30m、8h、24h 这样的时长，或留空表示不限制', field)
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
  if (!form.name.trim()) return msg('请填写会话名称')
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(form.name.trim())) return msg('会话名称请使用小写字母、数字或中划线')
  return ttlProblem(form.ttl || '')
}

/**
 * The name a clone suggests before the operator edits it.
 *
 * `<source>-new` mirrors the source, and an existing name (including a
 * terminal session still in the recycle bin) advances the numeric suffix so a
 * clone never collides with a record the operator still sees. The result stays
 * within the 63-character DNS label budget.
 */
export function suggestCloneSessionName(sourceName: string, existingNames: readonly string[]): string {
  const taken = new Set(existingNames)
  const base = sourceName || 'sess'
  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? '-new' : `-new-${index}`
    const prefix = base.slice(0, Math.max(1, 63 - suffix.length)).replace(/[-.]+$/, '')
    const candidate = `${prefix || 'sess'}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  return `${base.slice(0, 50)}-${Date.now().toString(36)}`
}

/**
 * Why a session cannot be connected to an AI client yet, or null when it can.
 *
 * Token issuance is only legal for a Ready session. Saying "wait for Ready" on
 * an expired or revoked row hides the real answer — those sessions can never
 * become Ready again, so the operator has to create a new one.
 */
export function sessionConnectBlockedReason(phase: string | undefined): string | null {
  if (phase === 'Ready') return null
  if (phase === 'Pending') return msg('会话还在准备中，就绪后才能接入 AI')
  if (phase === 'Expired') return msg('会话已过期，不能再签发令牌；请新建会话')
  if (phase === 'Revoked') return msg('会话已撤销，不能接入；请新建会话')
  return msg('只有就绪的会话可以接入 AI')
}

/** True for a phase that can never become usable again. */
export function isSessionTerminal(phase: string | undefined): boolean {
  return phase === 'Expired' || phase === 'Revoked'
}

/**
 * Splits a group's session records into what can still be used and what the
 * console keeps in its recycle bin. The API returns both; the panel shows active
 * records first and moves revoked/expired records to a separate view instead of
 * mixing records that can no longer connect into the current list.
 */
export function sessionBucketsOf(items: readonly AgentSession[]): { active: AgentSession[]; trashed: AgentSession[] } {
  const active: AgentSession[] = []
  const trashed: AgentSession[] = []
  for (const item of items) {
    if (isSessionTerminal(item.status?.phase)) trashed.push(item)
    else active.push(item)
  }
  return { active, trashed }
}

/** The two effects an authorisation can carry. */
export const PERMISSION_EFFECTS: Array<{ value: AgentPermissionInput['effect']; label: string; hint: string }> = [
  {
    value: 'Allow',
    get label() {
      return msg('允许')
    },
    get hint() {
      return msg('会话可以操作命中的对象')
    },
  },
  {
    value: 'Deny',
    get label() {
      return msg('拒绝')
    },
    get hint() {
      return msg('会话即使命中其它允许规则也不能操作这些对象')
    },
  },
]

export interface PermissionDraft {
  name: string
  namespaces: string[]
  kinds?: string[]
  effect?: AgentPermissionInput['effect']
  ttl?: string
  tools?: string[]
}

/**
 * Why an authorisation cannot be submitted, or null.
 *
 * A Deny rule that names no object is a blanket denial; it is expressible in the
 * model but it is almost never what an operator means, and the console asks
 * whether they meant it rather than silently denying a whole namespace.
 */
export function permissionProblem(input: PermissionDraft): string | null {
  if (!input.name.trim()) return msg('请填写授权名称')
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(input.name.trim())) return msg('授权名称请使用小写字母、数字或中划线')
  if (!input.namespaces.length) return msg('请至少选择一个命名空间')
  const badNamespace = input.namespaces.find((namespace) => !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(namespace))
  if (badNamespace) return msg('命名空间名称不合法：{{0}}；请使用小写字母、数字和中划线', badNamespace)
  if (input.tools !== undefined) {
    if (!input.tools.length) return msg('请至少填写一个可授权工具')
    const invalid = input.tools.filter((tool) => !(agentReadTools as string[]).includes(tool))
    if (invalid.length)
      return msg('以下工具不在可授权范围内：{{0}}；可授权工具：{{1}}', invalid.join(msg('、')), agentReadTools.join(msg('、')))
  }
  return ttlProblem(input.ttl || '')
}

/** The confirmation a Deny rule asks for before it is submitted. */
export function denyConfirmation(input: Pick<AgentPermissionInput, 'namespaces' | 'kinds'>): string {
  const scope = input.kinds?.length ? input.kinds.join(msg('、')) : msg('全部类型')
  return msg('拒绝规则会让会话无法操作 {{0}} 下的{{1}}；确定创建吗？', input.namespaces.join(msg('、')), scope)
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

/** The namespace list a comma, Chinese-comma or whitespace separated field describes. */
export function parseNamespaces(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/** The tool list a comma or whitespace separated field describes. */
export function parseTools(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * The label pairs a textarea describes, or the first pair that is not key=value.
 *
 * A malformed pair used to be dropped silently, so the authorization was written
 * without the filter the operator thought they had set. Reporting the entry
 * keeps the draft from turning into a wider grant than the form says.
 */
export function parseMatchLabels(value: string): { labels: Record<string, string>; problem: string | null } {
  return parseMatchLabelList(value.split(/[,，\n]/))
}

/** Parse label/annotation entries the selector keeps as separate tags. */
export function parseMatchLabelList(entries: readonly string[]): { labels: Record<string, string>; problem: string | null } {
  const labels: Record<string, string> = {}
  for (const raw of entries) {
    const entry = raw.trim()
    if (!entry) continue
    const separator = entry.indexOf('=')
    const key = separator > 0 ? entry.slice(0, separator).trim() : ''
    const labelValue = separator > 0 ? entry.slice(separator + 1).trim() : ''
    if (!key || !labelValue) {
      return { labels, problem: msg('标签选择中的「{{0}}」请写成 key=value，例如 app=shop-web', entry) }
    }
    labels[key] = labelValue
  }
  return { labels, problem: null }
}
