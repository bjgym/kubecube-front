import { describe, expect, it } from 'vitest'
import { confirmedTest, savedChannels, testReceipt } from '@/domain/alert-test'

const scope = { cluster: 'east', namespace: 'ns' }
const metadata = { name: 'alerts', namespace: 'ns', uid: 'uid1', resourceVersion: '2' }
const receivers = [
  {
    name: 'primary',
    webhookConfigs: [{ url: 'https://example.invalid' }, { urlSecret: { name: 'private', key: 'secret' }, sendResolved: true }],
  },
  {
    name: 'backup',
    wechatConfigs: [{ corpID: 'corp', toUser: 'user' }],
    emailConfigs: [{ to: 'mail@example.invalid', authPassword: { name: 'private', key: 'key' } }],
  },
]
const config = { metadata, spec: { receivers } }
const saved = savedChannels(config, scope)

describe('saved channel delivery', () => {
  it('pins all receivers with stable ordinals per type and no raw destinations or selectors', () => {
    expect(saved.map((o) => o.label)).toEqual(['primary · Webhook 1', 'primary · Webhook 2', 'backup · 企业微信 1', 'backup · 邮件 1'])
    const req = confirmedTest(saved[1]!, 'resolved', 'alerts')!
    expect(req.target).toEqual({
      ...scope,
      config: 'alerts',
      uid: 'uid1',
      resourceVersion: '2',
      receiver: 'primary',
      channel: 'webhook',
      number: 2,
    })
    expect(req.requestId).toMatch(/^[a-f0-9]{32}$/)
    expect(JSON.stringify([req, saved])).not.toMatch(/private|key|corp|example.invalid/)
    expect(confirmedTest(saved[1]!, 'resolved', 'alerts')?.requestId).not.toEqual(req.requestId)
  })
  it('refuses ambiguous or stale resources and wrong confirmations', () => {
    expect(savedChannels(config, { ...scope, namespace: 'other' })).toEqual([])
    for (const invalid of [{ uid: '' }, { resourceVersion: '' }, { namespace: '' }]) {
      expect(savedChannels({ ...config, metadata: { ...metadata, ...invalid } }, scope)).toEqual([])
    }
    expect(savedChannels({ metadata, spec: { receivers: [receivers[0], receivers[0]] } }, scope)).toEqual([])
    expect(confirmedTest(saved[0]!, 'resolved', 'alerts')).toBeUndefined()
    expect(confirmedTest(saved[0]!, 'firing', 'ALERTS')).toBeUndefined()
  })
  it('only displays matching receipts from a closed vocabulary', () => {
    const req = confirmedTest(saved[0]!, 'firing', 'alerts')!
    const receipt = {
      requestId: req.requestId,
      time: new Date().toISOString(),
      channel: 'webhook',
      number: 1,
      phase: 'firing',
      status: 'accepted',
      message: 'private',
    }
    const accepted = testReceipt(req, receipt, false)
    expect(accepted.status).toBe('accepted')
    expect(accepted.cooldown).toBeGreaterThan(Date.now())
    expect(accepted.message).not.toContain('private')
    for (const incorrect of [
      { requestId: 'other' },
      { time: 'bad' },
      { channel: 'email' },
      { number: 2 },
      { phase: 'resolved' },
      { status: 'private' },
      { status: 'constructor' },
    ]) {
      expect(testReceipt(req, { ...receipt, ...incorrect }, false).status).toBe('unknown')
    }
    expect(testReceipt(req, receipt, true).status).toBe('unknown')
    expect(testReceipt(req, { ...receipt, status: 'forbidden' }, true)).toMatchObject({ status: 'forbidden', cooldown: 0 })
    expect(testReceipt(req, undefined, true).status).toBe('unknown')
  })
})
