export interface AlertReceiverForm {
  type: 'wechat' | 'email' | 'webhook'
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
  authPassword: string
  secretName: string
  secretKey: string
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
    authPassword: '',
    secretName: '',
    secretKey: '',
    url: '',
    maxAlerts: 0,
  }
}

export function alertReceiverToKube(channel: AlertReceiverForm): Record<string, unknown> {
  const secret = channel.secretName ? { name: channel.secretName, ...(channel.secretKey ? { key: channel.secretKey } : {}) } : undefined
  if (channel.type === 'wechat')
    return {
      sendResolved: channel.sendResolved,
      ...(channel.toUser ? { toUser: channel.toUser } : {}),
      ...(channel.toParty ? { toParty: channel.toParty } : {}),
      ...(channel.toTag ? { toTag: channel.toTag } : {}),
      ...(channel.apiURL ? { apiURL: channel.apiURL } : {}),
      ...(channel.corpID ? { corpID: channel.corpID } : {}),
      ...(channel.agentID ? { agentID: channel.agentID } : {}),
      ...(secret ? { apiSecret: secret } : {}),
    }
  if (channel.type === 'email')
    return {
      sendResolved: channel.sendResolved,
      to: channel.to,
      ...(channel.from ? { from: channel.from } : {}),
      ...(channel.smarthost ? { smarthost: channel.smarthost } : {}),
      ...(channel.authUsername ? { authUsername: channel.authUsername } : {}),
      ...(channel.authPassword ? { authPassword: channel.authPassword } : {}),
      ...(secret ? { authSecret: secret } : {}),
    }
  return {
    sendResolved: channel.sendResolved,
    url: channel.url,
    ...(channel.maxAlerts ? { maxAlerts: channel.maxAlerts } : {}),
  }
}

export function buildAlertReceiver(channels: AlertReceiverForm[], name: string, existing: Record<string, any> = {}): Record<string, any> {
  const receiver: Record<string, any> = { ...existing, name }
  delete receiver.wechatConfigs
  delete receiver.webhookConfigs
  delete receiver.emailConfigs
  for (const channel of channels) {
    const payload = alertReceiverToKube(channel)
    if (channel.type === 'wechat') {
      if (!channel.toUser && !channel.toParty && !channel.toTag) continue
      ;(receiver.wechatConfigs ||= []).push(payload)
    } else if (channel.type === 'email') {
      if (!channel.to) continue
      ;(receiver.emailConfigs ||= []).push(payload)
    } else {
      if (!channel.url) continue
      ;(receiver.webhookConfigs ||= []).push(payload)
    }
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
  const wechatConfigs = Array.isArray(raw.wechatConfigs) ? raw.wechatConfigs : []
  const emailConfigs = Array.isArray(raw.emailConfigs) ? raw.emailConfigs : []
  const webhookConfigs = Array.isArray(raw.webhookConfigs) ? raw.webhookConfigs : []
  return [
    ...wechatConfigs.map((config: unknown) => {
      const entry = record(config)
      const secret = record(entry.apiSecret)
      return {
        ...newAlertReceiver('wechat'),
        sendResolved: Boolean(entry.sendResolved),
        toUser: String(entry.toUser || ''),
        toParty: String(entry.toParty || ''),
        toTag: String(entry.toTag || ''),
        apiURL: String(entry.apiURL || ''),
        corpID: String(entry.corpID || ''),
        agentID: String(entry.agentID || ''),
        secretName: String(secret.name || ''),
        secretKey: String(secret.key || ''),
      }
    }),
    ...emailConfigs.map((config: unknown) => {
      const entry = record(config)
      const secret = record(entry.authSecret)
      return {
        ...newAlertReceiver('email'),
        sendResolved: Boolean(entry.sendResolved),
        to: String(entry.to || ''),
        from: String(entry.from || ''),
        smarthost: String(entry.smarthost || ''),
        authUsername: String(entry.authUsername || ''),
        authPassword: String(entry.authPassword || ''),
        secretName: String(secret.name || ''),
        secretKey: String(secret.key || ''),
      }
    }),
    ...webhookConfigs.map((config: unknown) => {
      const entry = record(config)
      return {
        ...newAlertReceiver('webhook'),
        sendResolved: Boolean(entry.sendResolved),
        url: String(entry.url || ''),
        maxAlerts: Number(entry.maxAlerts || 0),
      }
    }),
  ]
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
  return Boolean(channel.url?.trim())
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
  if (!channelIsDeliverable(channel)) return '缺少目标，请填写接收人或地址'
  if (channel.type === 'webhook') {
    if (!validAddress(channel.url)) return '请输入完整的 HTTP 或 HTTPS Webhook 地址'
    if (channel.maxAlerts !== null && channel.maxAlerts !== undefined && (!Number.isInteger(channel.maxAlerts) || channel.maxAlerts < 0))
      return '最大告警数必须是非负整数'
    return null
  }
  if (!!channel.secretName !== !!channel.secretKey) return 'Secret 名称和键需要一起填写'
  if (channel.secretName && (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(channel.secretName) || !/^[\w.-]+$/.test(channel.secretKey)))
    return 'Secret 名称或键格式无效'
  if (channel.type === 'email') {
    if (channel.to.split(',').some((address) => !emailAddress.test(address.trim()))) return '收件人邮箱格式无效，多个地址请用英文逗号分隔'
    if (channel.from && !emailAddress.test(channel.from)) return '发件人邮箱格式无效'
    if (channel.smarthost) {
      const parts = /^(?:[^\s:]+|\[[a-f0-9:]+\]):(\d+)$/i.exec(channel.smarthost)
      if (!parts || Number(parts[1]) < 1 || Number(parts[1]) > 65535) return '请填写 SMTP 主机和有效端口，例如 smtp.example.com:465'
    }
    if (channel.authPassword && channel.secretName) return '请只选择一种 SMTP 凭据方式'
    if ((channel.authPassword || channel.secretName) && !channel.authUsername?.trim()) return '使用 SMTP 凭据时请填写用户名'
  } else {
    if (channel.apiURL && !validAddress(channel.apiURL)) return '企业微信 API URL 必须是完整的 HTTP 或 HTTPS 地址'
    for (const value of [channel.toUser, channel.toParty, channel.toTag])
      if (value && value.split('|').some((item) => !item.trim())) return '接收人列表中存在空项'
    if ([channel.toParty, channel.toTag].some((ids) => ids && !/^\d+(?:\|\d+)*$/.test(ids))) return '部门和标签 ID 请用数字，多项用 | 分隔'
    if (channel.agentID && !/^\d+$/.test(channel.agentID)) return 'AgentID 必须为数字'
    if (
      [channel.corpID, channel.agentID, channel.secretName].some(Boolean) &&
      !(channel.corpID?.trim() && channel.agentID && channel.secretName)
    )
      return '自定义企业应用需同时填写 CorpID、AgentID 和 Secret'
  }
  return null
}

export function channelSummary(channels: AlertReceiverForm[]) {
  const labels = { wechat: '企业微信', email: '邮件', webhook: 'Webhook' }
  return channels.length
    ? channels.map((c) => labels[c.type] + (c.sendResolved ? '（含恢复）' : '（仅告警）')).join('、')
    : '无受支持的通知渠道'
}

/** The reason a save is refused, or null when the configuration can notify. */
export function receiverProblem(channels: AlertReceiverForm[]): string | null {
  if (!channels.length) return '至少添加一个通知渠道，否则该配置不会发出任何告警'
  const deliverable = channels.filter(channelIsDeliverable)
  if (!deliverable.length) return '所有通知渠道都缺少目标，请至少填写一个接收人或地址'
  // An undeliverable channel next to a working one is still a silent loss:
  // the operator configured a channel and expects it to fire.
  const empty = channels.length - deliverable.length
  if (empty) return `有 ${empty} 个渠道没有填写目标，保存后不会生效；请补全或移除它们`
  for (const [index, channel] of channels.entries()) {
    const problem = channelProblem(channel)
    if (problem) return '渠道 ' + (index + 1) + ' · ' + problem
  }
  return null
}
