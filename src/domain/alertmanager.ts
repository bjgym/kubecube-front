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
  if (channel.type === 'wechat') return Boolean(channel.toUser || channel.toParty || channel.toTag)
  if (channel.type === 'email') return Boolean(channel.to)
  return Boolean(channel.url)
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
  return null
}
