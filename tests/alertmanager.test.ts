import { describe, expect, it } from 'vitest'
import {
  alertReceiversToForm,
  alertReceiverToKube,
  channelPreview,
  channelProblem,
  checkChannelReferences,
  buildAlertReceiver,
  buildAlertRoute,
  buildAlertmanagerSpec,
  channelIsDeliverable,
  newAlertReceiver,
  receiverProblem,
  type AlertReceiverForm,
} from '@/domain/alertmanager'

function channelsOf(receiver: Record<string, any>): AlertReceiverForm[] {
  return alertReceiversToForm(receiver)
}

describe('Alertmanager receiver form', () => {
  it('groups WeCom, email and webhook channels into one receiver', () => {
    const wechat = newAlertReceiver('wechat')
    wechat.toUser = 'ops'
    wechat.apiSecret = { name: 'wechat-secret', key: 'token' }
    const email = newAlertReceiver('email')
    email.to = 'ops@example.com'
    email.smarthost = 'smtp.example.com:465'
    email.authUsername = 'alert'
    email.authPassword = { name: 'smtp-credentials', key: 'password' }
    const webhook = newAlertReceiver('webhook')
    webhook.url = 'https://hooks.example.com/alert'
    webhook.maxAlerts = 5
    expect(buildAlertReceiver([wechat, email, webhook], 'oncall', { extra: true })).toEqual({
      name: 'oncall',
      extra: true,
      wechatConfigs: [
        {
          sendResolved: true,
          toUser: 'ops',
          apiSecret: { name: 'wechat-secret', key: 'token' },
        },
      ],
      emailConfigs: [
        {
          sendResolved: true,
          to: 'ops@example.com',
          smarthost: 'smtp.example.com:465',
          authUsername: 'alert',
          authPassword: { name: 'smtp-credentials', key: 'password' },
        },
      ],
      webhookConfigs: [{ sendResolved: true, url: 'https://hooks.example.com/alert', maxAlerts: 5 }],
    })
  })

  it('drops channels without a target and clears old channel arrays', () => {
    const wechat = newAlertReceiver('wechat')
    expect(buildAlertReceiver([wechat], 'oncall', { wechatConfigs: [{ toUser: 'old' }] })).toEqual({ name: 'oncall' })
  })

  it('fills the form from every configured channel, not a blank webhook', () => {
    const receiver = {
      name: 'oncall',
      wechatConfigs: [
        {
          sendResolved: false,
          toUser: 'ops',
          toParty: 'dev',
          toTag: 'oncall',
          apiURL: 'https://qyapi.example.com',
          corpID: 'corp',
          agentID: '1000002',
          apiSecret: { name: 'wechat-secret', key: 'token' },
        },
      ],
      emailConfigs: [
        {
          sendResolved: true,
          to: 'ops@example.com',
          from: 'alert@example.com',
          smarthost: 'smtp.example.com:465',
          authUsername: 'alert',
          authPassword: { name: 'smtp-credentials', key: 'password' },
          authSecret: { name: 'mail-secret', key: 'password' },
        },
      ],
      webhookConfigs: [{ sendResolved: true, url: 'https://hooks.example.com/alert', maxAlerts: 5 }],
    }
    expect(channelsOf(receiver).map((channel) => channel.type)).toEqual(['wechat', 'email', 'webhook'])
    expect(channelsOf(receiver)[0]).toMatchObject({ toParty: 'dev', toTag: 'oncall', apiURL: 'https://qyapi.example.com' })
    expect(channelsOf(receiver)[1]).toMatchObject({
      from: 'alert@example.com',
      authPassword: { name: 'smtp-credentials', key: 'password' },
      authSecret: { name: 'mail-secret', key: 'password' },
    })
  })

  it('open-then-save keeps the receiver, its channels and the route fields', () => {
    const existing = {
      metadata: { name: 'platform-alerts' },
      spec: {
        route: {
          receiver: 'default',
          groupBy: ['alertname', 'namespace'],
          groupWait: '30s',
          groupInterval: '5m',
          repeatInterval: '4h',
          matchers: ['kubecube_io_owner=platform'],
        },
        receivers: [
          { name: 'default', webhookConfigs: [{ sendResolved: true, url: 'https://hooks.example.com/old' }] },
          { name: 'secondary', emailConfigs: [{ sendResolved: true, to: 'oncall@example.com' }] },
        ],
      },
    }
    const receiver = existing.spec.receivers[0] as Record<string, any>
    const channels = channelsOf(receiver)
    expect(channels).toHaveLength(1)
    expect(channels[0]).toMatchObject({ type: 'webhook', url: 'https://hooks.example.com/old' })

    const spec = buildAlertmanagerSpec({
      existingSpec: existing.spec,
      receiverName: 'default',
      routeReceiver: 'default',
      channels,
      route: {},
    })
    expect(spec.receivers).toHaveLength(2)
    expect(spec.receivers[1]).toEqual(existing.spec.receivers[1])
    expect(spec.receivers[0]).toEqual(existing.spec.receivers[0])
    expect(spec.route).toEqual(existing.spec.route)
  })

  it('merges edited route fields and keeps the ones the form does not own', () => {
    const spec = buildAlertmanagerSpec({
      existingSpec: {
        route: {
          receiver: 'default',
          groupBy: ['alertname'],
          groupWait: '30s',
          matchers: ['kubecube_io_owner=platform'],
          continue: true,
          routes: [{ receiver: 'secondary', match: { severity: 'critical' } }],
        },
        receivers: [{ name: 'default', webhookConfigs: [{ url: 'https://old.example.com' }] }],
      },
      receiverName: 'default',
      routeReceiver: 'default',
      channels: [],
      route: { groupWait: '1m', repeatInterval: '4h', groupBy: ['alertname', 'namespace'] },
    })
    expect(spec.route).toMatchObject({
      groupWait: '1m',
      repeatInterval: '4h',
      groupBy: ['alertname', 'namespace'],
      continue: true,
      routes: [{ receiver: 'secondary', match: { severity: 'critical' } }],
    })
    expect(spec.route).not.toHaveProperty('groupInterval')
  })

  it('builds a route with the owner matcher and the four group knobs', () => {
    expect(
      buildAlertRoute('default', {
        groupBy: ['alertname', 'cluster'],
        groupWait: '30s',
        groupInterval: '5m',
        repeatInterval: '4h',
      }),
    ).toEqual({
      receiver: 'default',
      groupBy: ['alertname', 'cluster'],
      groupWait: '30s',
      groupInterval: '5m',
      repeatInterval: '4h',
    })
  })

  it('drops undefined route values instead of writing empty strings', () => {
    const spec = buildAlertmanagerSpec({
      receiverName: 'default',
      routeReceiver: 'default',
      channels: [],
      route: { groupWait: '', groupInterval: '  ', repeatInterval: '' },
    })
    expect(spec.route).toEqual({ receiver: 'default' })
  })
})

describe('receiver deliverability', () => {
  it('treats a channel with no destination as not delivering', () => {
    expect(channelIsDeliverable(newAlertReceiver('wechat'))).toBe(false)
    expect(channelIsDeliverable({ ...newAlertReceiver('wechat'), toUser: 'ops' })).toBe(true)
    expect(channelIsDeliverable({ ...newAlertReceiver('wechat'), toParty: '2' })).toBe(true)
    expect(channelIsDeliverable({ ...newAlertReceiver('wechat'), toTag: '1' })).toBe(true)
    expect(channelIsDeliverable(newAlertReceiver('email'))).toBe(false)
    expect(channelIsDeliverable({ ...newAlertReceiver('email'), to: 'ops@example.com' })).toBe(true)
    expect(channelIsDeliverable(newAlertReceiver('webhook'))).toBe(false)
    expect(channelIsDeliverable({ ...newAlertReceiver('webhook'), url: 'https://hooks.example.com' })).toBe(true)
  })

  it('refuses a configuration that cannot notify and says why', () => {
    expect(receiverProblem([])).toContain('至少添加一个通知渠道')
    expect(receiverProblem([newAlertReceiver('webhook')])).toContain('缺少目标')
    // A half-filled channel beside a working one would silently never fire.
    expect(receiverProblem([{ ...newAlertReceiver('email'), to: 'ops@example.com' }, newAlertReceiver('webhook')])).toContain('1 个渠道')
    expect(receiverProblem([{ ...newAlertReceiver('email'), to: 'ops@example.com' }])).toBeNull()
  })
})

describe('channel references', () => {
  const mail = {
    to: 'ops@example.invalid',
    authUsername: 'operator',
    authPassword: { name: 'smtp', key: 'password', optional: false },
    authSecret: { name: 'smtp', key: 'cram', optional: true },
    requireTLS: true,
    headers: [{ key: 'team', value: 'payments' }],
  }
  const hook = { urlSecret: { name: 'hook', key: 'target', optional: false }, httpConfig: { followRedirects: false }, maxAlerts: 0 }
  const receiver = { name: 'team', emailConfigs: [mail], webhookConfigs: [hook], slackConfigs: [{ channel: 'ops' }] }
  it('round-trips independent SMTP keys, URL selectors, unknown fields, and omitted defaults', () => {
    const channels = channelsOf(receiver)
    expect(receiverProblem(channels)).toBeNull()
    expect(buildAlertReceiver(channels, 'team', receiver)).toEqual(receiver)
    const webhook = channels[1]!
    expect(webhook.urlSource).toBe('urlSecret')
    expect(webhook.url).toBe('')
    expect(channelPreview(webhook, receiver).receivers).toEqual([{ name: 'channel-preview', webhookConfigs: [hook] }])
  })
  it('keeps channel-specific properties bound to the original even after a sibling is removed', () => {
    const row = { ...receiver, webhookConfigs: [{ url: 'https://example.invalid/old', httpConfig: { followRedirects: true } }, hook] }
    const channels = channelsOf(row)
    channels.splice(1, 1)
    channels[1]!.maxAlerts = 7
    expect(buildAlertReceiver(channels, 'team', row).webhookConfigs).toEqual([{ ...hook, maxAlerts: 7 }])
    expect(row.webhookConfigs[1]).toMatchObject({ maxAlerts: 0 })
  })
  it('switches URL source without retaining the previous active destination', () => {
    const existing = { webhookConfigs: [{ ...hook, url: 'https://example.invalid/fallback' }] }
    const row = channelsOf(existing)[0]!
    expect(row.url).toBe('')
    expect(alertReceiverToKube(row, existing)).toEqual(existing.webhookConfigs[0])
    expect(alertReceiverToKube({ ...row, urlSource: 'url', url: 'https://example.invalid/new' }, existing)).toEqual({
      url: 'https://example.invalid/new',
      httpConfig: hook.httpConfig,
      maxAlerts: 0,
    })
    const added = {
      ...newAlertReceiver('webhook'),
      urlSource: 'urlSecret' as const,
      url: 'https://example.invalid/stale',
      urlSecret: hook.urlSecret,
    }
    expect(alertReceiverToKube(added)).toEqual({ sendResolved: true, urlSecret: hook.urlSecret })
    expect(channelProblem({ ...row, urlSecret: { name: 'hook' } })).toContain('一起填写')
  })
  it('never renders or resubmits a legacy untyped credential', () => {
    const existing = { emailConfigs: [{ ...mail, authPassword: 'legacy-test-placeholder' }] }
    const row = channelsOf(existing)[0]!
    expect(JSON.stringify(row)).not.toContain('legacy-test-placeholder')
    expect(channelProblem(row)).toContain('authPassword')
    expect(() => alertReceiverToKube(row, existing)).toThrow('authPassword')
    row.authPassword = mail.authPassword
    expect(alertReceiverToKube(row, existing)).toEqual(mail)
  })
  it('checks all active references, once per object, without leaking read errors', async () => {
    const reads: string[] = []
    const [email, webhook] = channelsOf(receiver)
    expect(
      await checkChannelReferences(email!, async (name) => {
        reads.push(name)
        return new Set(['password'])
      }),
    ).toContain('authSecret')
    expect(reads).toEqual(['smtp'])
    expect(await checkChannelReferences(email!, async () => new Set(['password', 'cram']))).toBeNull()
    expect(await checkChannelReferences(webhook!, async () => new Set())).toContain('urlSecret')
    expect(
      await checkChannelReferences(webhook!, async () => {
        throw Error('do-not-render')
      }),
    ).not.toContain('do-not-render')
    expect(
      await checkChannelReferences({ ...webhook!, urlSource: 'url', url: 'https://example.invalid' }, async () => {
        throw Error('not applicable')
      }),
    ).toBeNull()
  })
})
