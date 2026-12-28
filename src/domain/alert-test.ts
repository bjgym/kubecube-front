import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

const channelTypes = {
  get wechat() {
    return msg('企业微信')
  },
  get email() {
    return msg('邮件')
  },
  webhook: 'Webhook',
} as const
type Kind = keyof typeof channelTypes
export type Phase = 'firing' | 'resolved'
export interface SavedChannel {
  target: {
    cluster: string
    namespace: string
    config: string
    uid: string
    resourceVersion: string
    receiver: string
    channel: Kind
    number: number
  }
  allowRecovery: boolean
  label: string
}

// Keep channel addressing independent of the editor. Never copy a saved
// transport URL, credential selector, recipient address or draft into a request.
export function savedChannels(item: KubeResource, scope: { cluster: string; namespace: string }): SavedChannel[] {
  const { uid, resourceVersion, name: config, namespace } = item.metadata
  const { cluster } = scope
  const receivers = item.spec?.receivers
  if (!cluster || !uid || !resourceVersion || !config || !namespace || namespace !== scope.namespace || !Array.isArray(receivers)) return []
  const options: SavedChannel[] = []
  for (const receiver of receivers) {
    const name = receiver?.name
    if (typeof name !== 'string' || !name.trim() || receivers.filter((r) => r?.name === name).length !== 1) continue
    for (const channel of Object.keys(channelTypes) as Kind[]) {
      const entries = receiver[channel + 'Configs']
      if (!Array.isArray(entries)) continue
      entries.forEach((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return
        const number = index + 1
        options.push({
          target: { cluster, namespace, config, uid, resourceVersion, receiver: name, channel, number },
          allowRecovery: entry.sendResolved === true,
          label: name + ' · ' + channelTypes[channel] + ' ' + number,
        })
      })
    }
  }
  return options
}

export function confirmedTest(option: SavedChannel, phase: Phase, confirm: string) {
  if (confirm !== option.target.config || (phase === 'resolved' && !option.allowRecovery)) return
  const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return { target: option.target, phase, confirm, requestId, requestedAt: new Date().toISOString() }
}

const receipts = {
  get accepted() {
    return msg('通知服务已接受试发，请向接收人核实。')
  },
  get expired() {
    return msg('试发确认已过期，请校准设备时间后重新确认。')
  },
  get unapproved() {
    return msg('当前用户、配置版本或渠道未获试发批准，请联系平台管理员。')
  },
  get forbidden() {
    return msg('请检查配置的读取、修改权限及所需的 Secret 读取权限。')
  },
  get changed() {
    return msg('配置或凭据已变更，请刷新列表并重新核准。')
  },
  get 'recovery-disabled'() {
    return msg('请在已保存的渠道及平台审批中开启恢复通知。')
  },
  get unsupported() {
    return msg('渠道信息不完整、依赖全局配置或不符合出口策略，请联系平台管理员。')
  },
  get duplicate() {
    return msg('此渠道刚刚受理过同类试发，请等待一分钟。')
  },
  get unavailable() {
    return msg('未能核对配置或登记试发，没有发送。')
  },
  get rejected() {
    return msg('通知服务未完全接受本次试发，请核对渠道配置及接收情况。')
  },
  get unknown() {
    return msg('未收到明确回执，投递结果未知。请先核实接收情况，勿重复试发。')
  },
  get simulated() {
    return msg('模拟环境未发送通知。')
  },
} as const

export function testReceipt(req: NonNullable<ReturnType<typeof confirmedTest>>, value: unknown, failed: boolean) {
  const data = (value ?? {}) as Record<string, unknown>
  const valid =
    data.requestId === req.requestId &&
    data.channel === req.target.channel &&
    data.number === req.target.number &&
    data.phase === req.phase &&
    typeof data.time === 'string' &&
    Number.isFinite(Date.parse(data.time)) &&
    typeof data.status === 'string' &&
    Object.prototype.hasOwnProperty.call(receipts, data.status) &&
    (!failed || data.status !== 'accepted')
  const status = valid ? (data.status as keyof typeof receipts) : 'unknown'
  return {
    status,
    message: receipts[status],
    time: valid ? new Date(data.time as string).toISOString() : new Date().toISOString(),
    cooldown: ['accepted', 'duplicate', 'unknown', 'rejected'].includes(status) ? Date.now() + 60_000 : 0,
  }
}
