import { msg } from '@/shell/i18n/messages'
import type { ExposureResult, WorkloadExposure, WorkloadRef } from './types'

export type ExposureFilter = 'all' | 'both' | 'unprotected' | 'open' | 'unknown' | 'hostNetwork'

function workloadKey(workload: WorkloadRef) {
  return [workload.namespace, workload.kind, workload.name].join('/')
}

// Older servers only identify a workload as unknown. Keep both directions
// uncertain unless a directional flag explicitly localizes the missing data.
export function exposureRows(result?: ExposureResult) {
  const missing = new Map(result?.unknown?.map((ref) => [workloadKey(ref), ref]))
  const rows = (result?.items ?? []).map((item) => {
    const unknown = missing.delete(workloadKey(item.workload))
    const both = item.hostNetwork || (unknown && !item.ingressUnknown && !item.egressUnknown)
    return {
      ...item,
      ingressUnknown: Boolean(both || item.ingressUnknown),
      egressUnknown: Boolean(both || item.egressUnknown),
      missing: false,
    }
  })
  for (const workload of missing.values()) {
    rows.push({
      workload,
      ingressUnknown: true,
      egressUnknown: true,
      ingressProtected: false,
      egressProtected: false,
      ingressExposure: [],
      egressExposure: [],
      missing: true,
    })
  }
  return rows
}

export type ExposureRow = ReturnType<typeof exposureRows>[number]

function entireCluster(row: WorkloadExposure) {
  return row.ingressExposure.some((entry) => entry.entireCluster) || row.egressExposure.some((entry) => entry.entireCluster)
}

export const exposureFilters: { value: ExposureFilter; label: string; matches: (row: ExposureRow) => boolean; description: string }[] = [
  {
    value: 'all',
    get label() {
      return msg('全部')
    },
    matches: () => true,
    get description() {
      return msg('当前分析范围内的工作负载')
    },
  },
  {
    value: 'both',
    get label() {
      return msg('双向有策略')
    },
    matches: (row) => row.ingressProtected && row.egressProtected,
    get description() {
      return msg('入站和出站均有策略选中，不代表全部流量已隔离')
    },
  },
  {
    value: 'unprotected',
    get label() {
      return msg('缺少策略')
    },
    matches: (row) => !row.missing && (!row.ingressProtected || !row.egressProtected),
    get description() {
      return msg('入站或出站至少有一个方向没有策略选中')
    },
  },
  {
    value: 'open',
    get label() {
      return msg('全域开放')
    },
    matches: entireCluster,
    get description() {
      return msg('至少有一个方向对整个集群开放部分或全部端口')
    },
  },
  {
    value: 'unknown',
    get label() {
      return msg('待确认')
    },
    matches: (row) => row.ingressUnknown || row.egressUnknown,
    get description() {
      return msg('至少一个方向的暴露范围无法完整判断')
    },
  },
  {
    value: 'hostNetwork',
    get label() {
      return msg('主机网络')
    },
    matches: (row) => !!row.hostNetwork,
    get description() {
      return msg('使用主机网络的工作负载')
    },
  },
]

export function exposureGroups(rows: ExposureRow[]) {
  return exposureFilters.map((filter) => ({ ...filter, count: rows.filter(filter.matches).length }))
}
