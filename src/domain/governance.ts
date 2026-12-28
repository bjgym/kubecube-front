import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

// Never interpret a missing page or repeated page as an empty binding set.
export async function allBindings(load: (page: number) => Promise<{ items: KubeResource[]; total?: number }>) {
  const items: KubeResource[] = []
  const seen = new Set<string>()
  let expected: number | undefined
  for (let page = 1; ; page++) {
    const result = await load(page)
    if (result.total !== undefined) {
      if (expected !== undefined && expected !== result.total) throw new Error(msg('绑定数量变化，请重新核查'))
      expected = result.total
    }
    for (const item of result.items) {
      const key = item.metadata.uid || [item.metadata.namespace, item.metadata.name].join('/')
      if (seen.has(key)) throw new Error(msg('绑定分页重复，请重新核查'))
      seen.add(key)
      items.push(item)
    }
    if ((expected === undefined && result.items.length < 1000) || expected === items.length) return { items }
    if (!result.items.length || (expected !== undefined && expected < items.length)) throw new Error(msg('绑定列表不完整'))
  }
}

export function scopeStep(key: string, tenant: string, project: string, cluster: string) {
  return JSON.stringify([
    key,
    tenant,
    ...(['project', 'namespaceQuota', 'member'].includes(key) ? [project] : []),
    ...(['namespaceQuota', 'tenantQuota'].includes(key) ? [cluster] : []),
  ])
}

export async function replaceGrant(
  retryGrant: boolean,
  revoke: () => Promise<unknown>,
  grant: () => Promise<unknown>,
  revoked: () => void,
  refresh: () => Promise<unknown>,
) {
  if (!retryGrant) {
    await revoke()
    revoked()
  }
  try {
    await grant()
  } finally {
    await refresh()
  }
}

export function quotaSummaryText(hard: Record<string, unknown>) {
  return ['cpu', 'memory']
    .map(
      (k, i) =>
        (i ? msg('内存') : 'CPU') +
        ' Request ' +
        (hard['requests.' + k] ?? msg('未设置')) +
        ' · Limit ' +
        (hard['limits.' + k] ?? msg('未设置')),
    )
    .join(' ｜ ')
}
