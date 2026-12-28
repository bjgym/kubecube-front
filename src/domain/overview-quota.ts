import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'
export function overviewQuota(quotas: KubeResource[], tenant: string, cluster: string, failed = false) {
  if (!cluster) return msg('请选择集群查看对应配额')
  const prefix = cluster + ' · '
  if (failed) return prefix + msg('配额读取失败，请刷新')
  const candidates = quotas.filter(
    (item) => item.metadata.labels?.['kubecube.io/tenant'] === tenant && item.metadata.labels?.['kubecube.io/cluster'] === cluster,
  )
  const quota = candidates[0]
  if (!quota) return prefix + msg('未找到该租户的配额')
  if (candidates.length !== 1) return prefix + msg('存在多份配额，请核对')
  const used = (quota.status as { used?: Record<string, string> } | undefined)?.used
  const hard = (quota.spec as { hard?: Record<string, string> } | undefined)?.hard
  const pair = (key: string) => (used?.[key] ?? msg('未知')) + ' / ' + (hard?.[key] ?? msg('未知'))
  return prefix + 'CPU ' + pair('requests.cpu') + (' ' + msg('· 内存') + ' ') + pair('requests.memory')
}
