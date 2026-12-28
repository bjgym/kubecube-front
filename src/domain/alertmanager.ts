import { msg } from '@/shell/i18n/messages'
type ChannelType = 'wechat' | 'email' | 'webhook'
type Credential = 'apiSecret' | 'authPassword' | 'authSecret' | 'urlSecret'
interface SecretRef {
  name?: string
  key?: string
  optional?: boolean
}
const arrays = { wechat: 'wechatConfigs', email: 'emailConfigs', webhook: 'webhookConfigs' } as const
const secrets: Record<ChannelType, Credential[]> = { wechat: ['apiSecret'], email: ['authPassword', 'authSecret'], webhook: ['urlSecret'] }

export interface AlertReceiverForm {
  type: ChannelType
  // Stable identity in the loaded receiver. Removing a sibling never shifts this index.
  origin?: { type: ChannelType; index: number; invalid: Credential[] }
  sendResolved: boolean
  toUser: string
  toParty: string
  toTag: string
  apiURL: string
  corpID: string
  agentID: string
  to: string
  from: string
  smarthost: string
  authUsername: string
  authPassword?: SecretRef
  authSecret?: SecretRef
  apiSecret?: SecretRef
  urlSecret?: SecretRef
  urlSource: 'url' | 'urlSecret'
  url: string
  maxAlerts: number
}

export function newAlertReceiver(type: AlertReceiverForm['type'] = 'wechat'): AlertReceiverForm {
  return {
    type,
    sendResolved: true,
    toUser: '',
    toParty: '',
    toTag: '',
    apiURL: '',
    corpID: '',
    agentID: '',
    to: '',
    from: '',
    smarthost: '',
    authUsername: '',
    urlSource: 'url',
    url: '',
    maxAlerts: 0,
  }
}

function credentialFields(channel: AlertReceiverForm): Credential[] {
  return channel.type === 'webhook' && channel.urlSource !== 'urlSecret' ? [] : secrets[channel.type]
}

function referenceProblem(channel: AlertReceiverForm): string | null {
  for (const field of credentialFields(channel)) {
    const ref = channel[field]
    if (ref !== undefined && (!ref || typeof ref !== 'object' || Array.isArray(ref))) return field + (' ' + msg('请使用 Secret 引用'))
    const name = ref?.name || '',
      key = ref?.key || ''
    if (!name && !key) {
      if (field === 'urlSecret' || channel.origin?.invalid.includes(field))
        return field + (' ' + msg('需要填写 Secret 名称和键，无法直接使用原有值'))
      continue
    }
    if (!name || !key) return field + (' ' + msg('的 Secret 名称和键需要一起填写'))
    if (
      name.length > 253 ||
      name.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part)) ||
      key.length > 253 ||
      !/^[-a-zA-Z0-9_.]+$/.test(key) ||
      key === '.' ||
      key.startsWith('..')
    )
      return field + (' ' + msg('的 Secret 名称或键格式无效'))
  }
  return null
}

// The probe reports whether a referenced key exists, never its value.
export async function checkChannelReferences(
  channel: AlertReceiverForm,
  readKeys: (name: string) => Promise<Set<string>>,
): Promise<string | null> {
  const issue = referenceProblem(channel)
  if (issue) return issue
  const seen = new Map<string, Set<string>>()
  for (const field of credentialFields(channel)) {
    const ref = channel[field]
    if (!ref?.name || !ref.key) continue
    try {
      const keys = seen.get(ref.name) ?? (await readKeys(ref.name))
      seen.set(ref.name, keys)
      if (!keys.has(ref.key)) return field + (' ' + msg('· Secret 中找不到指定的有效键，请核对名称、键和空间。'))
    } catch {
      return field + (' ' + msg('· 无法读取引用的 Secret，请确认其存在并检查当前空间的读取权限。'))
    }
  }
  return null
}

export function alertReceiverToKube(channel: AlertReceiverForm, receiver: Record<string, unknown> = {}): Record<string, unknown> {
  const problem = referenceProblem(channel)
  if (problem) throw new Error(problem)
  const entries = receiver[arrays[channel.type]]
  const original = channel.origin?.type === channel.type && Array.isArray(entries) ? record(entries[channel.origin.index]) : undefined
  const out: Record<string, unknown> = { ...original }
  if (!original || 'sendResolved' in original || channel.sendResolved) out.sendResolved = channel.sendResolved
  const set = (key: string, value: string | number | undefined) => {
    if (value) out[key] = value
    else if (original?.[key] !== value) delete out[key]
  }
  if (channel.type === 'wechat') {
    for (const key of ['toUser', 'toParty', 'toTag', 'apiURL', 'corpID', 'agentID'] as const) set(key, channel[key])
  } else if (channel.type === 'email') {
    for (const key of ['to', 'from', 'smarthost', 'authUsername'] as const) set(key, channel[key])
  } else {
    set('maxAlerts', channel.maxAlerts)
    if (channel.urlSource === 'urlSecret') {
      // The CRD gives urlSecret precedence. Keep an existing fallback URL, never add the hidden input's stale value.
      if (!original?.urlSecret) delete out.url
    } else {
      delete out.urlSecret
      set('url', channel.url)
    }
  }
  for (const field of credentialFields(channel)) {
    const ref = channel[field]
    if (ref?.name && ref.key)
      out[field] = {
        ...record(original?.[field]),
        name: ref.name,
        key: ref.key,
        ...(ref.optional !== undefined ? { optional: ref.optional } : {}),
      }
    else delete out[field]
  }
  return out
}

export function channelPreview(channel: AlertReceiverForm, receiver: Record<string, unknown> = {}) {
  const name = 'channel-preview'
  return { route: { receiver: name }, receivers: [{ name, [arrays[channel.type]]: [alertReceiverToKube(channel, receiver)] }] }
}

export function buildAlertReceiver(channels: AlertReceiverForm[], name: string, existing: Record<string, any> = {}): Record<string, any> {
  const receiver: Record<string, any> = { ...existing, name }
  delete receiver.wechatConfigs
  delete receiver.webhookConfigs
  delete receiver.emailConfigs
  for (const channel of channels) {
    if (!channelIsDeliverable(channel)) continue
    const key = arrays[channel.type]
    ;(receiver[key] ||= []).push(alertReceiverToKube(channel, existing))
  }
  return receiver
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/**
 * Reads a receiver back into the form. The editor used to open every receiver
 * as one blank webhook channel, so saving an untouched config rewrote the
 * channels it never showed. Every configured type is read back instead, which
 * is what makes "open then save" a no-op.
 */
export function alertReceiversToForm(receiver: Record<string, any> | undefined): AlertReceiverForm[] {
  const raw = record(receiver)
  return (['wechat', 'email', 'webhook'] as const).flatMap((type) => {
    const entries: unknown[] = Array.isArray(raw[arrays[type]]) ? raw[arrays[type]] : []
    return entries.map((config, index) => {
      const entry = record(config)
      const invalid: Credential[] = []
      const channel: AlertReceiverForm = {
        ...newAlertReceiver(type),
        origin: { type, index, invalid },
        sendResolved: Boolean(entry.sendResolved),
      }
      for (const field of secrets[type]) {
        const value = entry[field]
        if (value == null) continue
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          invalid.push(field)
          continue
        }
        const ref = record(value)
        channel[field] = {
          name: String(ref.name || ''),
          key: String(ref.key || ''),
          ...(typeof ref.optional === 'boolean' ? { optional: ref.optional } : {}),
        }
      }
      if (type === 'wechat') {
        for (const k of ['toUser', 'toParty', 'toTag', 'apiURL', 'corpID', 'agentID'] as const) channel[k] = String(entry[k] || '')
      } else if (type === 'email') {
        for (const k of ['to', 'from', 'smarthost', 'authUsername'] as const) channel[k] = String(entry[k] || '')
      } else {
        channel.urlSource = entry.urlSecret ? 'urlSecret' : 'url'
        channel.url = channel.urlSource === 'url' ? String(entry.url || '') : ''
        channel.maxAlerts = Number(entry.maxAlerts || 0)
      }
      return channel
    })
  })
}

/** The route fields the editor owns. Everything else on `route` is carried through untouched. */
export interface AlertRouteForm {
  groupBy?: string[]
  groupWait?: string
  groupInterval?: string
  repeatInterval?: string
  matchers?: string[]
}

export function buildAlertRoute(receiver: string, form: AlertRouteForm): Record<string, unknown> {
  const route: Record<string, unknown> = { receiver }
  if (form.groupBy?.length) route.groupBy = [...form.groupBy]
  if (form.groupWait?.trim()) route.groupWait = form.groupWait.trim()
  if (form.groupInterval?.trim()) route.groupInterval = form.groupInterval.trim()
  if (form.repeatInterval?.trim()) route.repeatInterval = form.repeatInterval.trim()
  if (form.matchers?.length) route.matchers = [...form.matchers]
  return route
}

/**
 * Merges the edited receiver into the config it was opened from. The receiver
 * keeps every field the form does not own, the other receivers are left alone,
 * and a route key the form never sent keeps its stored value -- the three bugs
 * that made an open-then-save wipe a working alert configuration.
 */
export function buildAlertmanagerSpec({
  existingSpec,
  receiverName,
  routeReceiver,
  channels,
  route,
}: {
  existingSpec?: Record<string, any>
  receiverName: string
  routeReceiver?: string
  channels: AlertReceiverForm[]
  route: AlertRouteForm
}): Record<string, any> {
  const existing = record(existingSpec)
  const stored = Array.isArray(existing.receivers) ? (existing.receivers as Record<string, any>[]) : []
  const matched = stored.find((item) => record(item).name === receiverName)
  const receivers = stored.length
    ? stored.map((item) => (record(item).name === receiverName ? buildAlertReceiver(channels, receiverName, record(item)) : item))
    : []
  if (!matched && receiverName) receivers.push(buildAlertReceiver(channels, receiverName))
  const routed = (routeReceiver || '').trim() || receiverName

  const mergedRoute: Record<string, any> = { ...record(existing.route) }
  for (const key of ['groupWait', 'groupInterval', 'repeatInterval'] as const) {
    if (!(key in route)) continue
    const value = (route[key] || '').trim()
    if (value) mergedRoute[key] = value
    else delete mergedRoute[key]
  }
  for (const key of ['groupBy', 'matchers'] as const) {
    if (!(key in route)) continue
    const value = route[key] || []
    if (Array.isArray(value) && value.length) mergedRoute[key] = [...value]
    else delete mergedRoute[key]
  }
  mergedRoute.receiver = routed || mergedRoute.receiver || receiverName

  return { ...existing, receivers, route: mergedRoute }
}

/**
 * Whether a channel actually sends anywhere.
 *
 * `buildAlertReceiver` drops a channel with no destination, which is the right
 * write behaviour -- an empty config block would make Alertmanager reject the
 * whole object. The editor then let the operator save a config with no channel
 * at all: it creates a receiver that can never notify, and the failure is
 * silent until an alert never arrives. The Vue editor refused this.
 */
export function channelIsDeliverable(channel: AlertReceiverForm): boolean {
  if (channel.type === 'wechat') return [channel.toUser, channel.toParty, channel.toTag].some((value) => value?.trim())
  if (channel.type === 'email') return Boolean(channel.to?.trim())
  return channel.urlSource === 'urlSecret' ? Boolean(channel.urlSecret?.name && channel.urlSecret?.key) : Boolean(channel.url?.trim())
}

function validAddress(value: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname && !/\s/.test(value)
  } catch {
    return false
  }
}
const emailAddress = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/
export function channelProblem(channel: AlertReceiverForm): string | null {
  const issue = referenceProblem(channel)
  if (issue) return issue
  if (!channelIsDeliverable(channel)) return msg('缺少目标，请填写接收人或地址')
  if (channel.type === 'webhook') {
    if (channel.urlSource !== 'urlSecret' && !validAddress(channel.url)) return msg('请输入完整的 HTTP 或 HTTPS Webhook 地址')
    if (channel.maxAlerts !== null && channel.maxAlerts !== undefined && (!Number.isInteger(channel.maxAlerts) || channel.maxAlerts < 0))
      return msg('最大告警数必须是非负整数')
    return null
  }

  if (channel.type === 'email') {
    if (channel.to.split(',').some((address) => !emailAddress.test(address.trim())))
      return msg('收件人邮箱格式无效，多个地址请用英文逗号分隔')
    if (channel.from && !emailAddress.test(channel.from)) return msg('发件人邮箱格式无效')
    if (channel.smarthost) {
      const parts = /^(?:[^\s:]+|\[[a-f0-9:]+\]):(\d+)$/i.exec(channel.smarthost)
      if (!parts || Number(parts[1]) < 1 || Number(parts[1]) > 65535) return msg('请填写 SMTP 主机和有效端口，例如 smtp.example.com:465')
    }
    if ((channel.authPassword?.name || channel.authSecret?.name) && !channel.authUsername?.trim())
      return msg('使用 SMTP 凭据时请填写用户名')
  } else {
    if (channel.apiURL && !validAddress(channel.apiURL)) return msg('企业微信 API URL 必须是完整的 HTTP 或 HTTPS 地址')
    for (const value of [channel.toUser, channel.toParty, channel.toTag])
      if (value && value.split('|').some((item) => !item.trim())) return msg('接收人列表中存在空项')
    if ([channel.toParty, channel.toTag].some((ids) => ids && !/^\d+(?:\|\d+)*$/.test(ids)))
      return msg('部门和标签 ID 请用数字，多项用 | 分隔')
    if (channel.agentID && !/^\d+$/.test(channel.agentID)) return msg('AgentID 必须为数字')
    if (
      [channel.corpID, channel.agentID, channel.apiSecret?.name].some(Boolean) &&
      !(channel.corpID?.trim() && channel.agentID && channel.apiSecret?.name)
    )
      return msg('自定义企业应用需同时填写 CorpID、AgentID 和 Secret')
  }
  return null
}

export function channelSummary(channels: AlertReceiverForm[]) {
  const labels = { wechat: msg('企业微信'), email: msg('邮件'), webhook: 'Webhook' }
  return channels.length
    ? channels.map((c) => labels[c.type] + (c.sendResolved ? msg('（含恢复）') : msg('（仅告警）'))).join(msg('、'))
    : msg('无受支持的通知渠道')
}

/** The reason a save is refused, or null when the configuration can notify. */
export function receiverProblem(channels: AlertReceiverForm[]): string | null {
  if (!channels.length) return msg('至少添加一个通知渠道，否则该配置不会发出任何告警')
  for (const [i, c] of channels.entries()) {
    const issue = referenceProblem(c)
    if (issue) return msg('渠道') + ' ' + (i + 1) + ' · ' + issue
  }
  const deliverable = channels.filter(channelIsDeliverable)
  if (!deliverable.length) return msg('所有通知渠道都缺少目标，请至少填写一个接收人或地址')
  // An undeliverable channel next to a working one is still a silent loss:
  // the operator configured a channel and expects it to fire.
  const empty = channels.length - deliverable.length
  if (empty) return msg('有 {{0}} 个渠道没有填写目标，保存后不会生效；请补全或移除它们', empty)
  for (const [index, channel] of channels.entries()) {
    const problem = channelProblem(channel)
    if (problem) return msg('渠道') + ' ' + (index + 1) + ' · ' + problem
  }
  return null
}
