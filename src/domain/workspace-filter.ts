import type { KubeResource } from '@/types/api'

/**
 * The workspace overview's search and cluster filter.
 *
 * The Vue landing page let an operator search a space by name, cluster name or
 * cluster display name and narrow the list to one cluster. The React page
 * dropped both, so a tenant with forty spaces could only scroll.
 */
export interface WorkspaceFilterable {
  name: string
  cluster: string
  clusterLabel?: string
  tenant?: string
  project?: string
}

export interface WorkspaceFilter {
  keyword: string
  cluster: string
}

export function matchesWorkspace(item: WorkspaceFilterable, filter: WorkspaceFilter): boolean {
  const cluster = filter.cluster.trim()
  if (cluster && item.cluster !== cluster) return false
  const keyword = filter.keyword.trim().toLowerCase()
  if (!keyword) return true
  return [item.name, item.cluster, item.clusterLabel || ''].some((value) => value.toLowerCase().includes(keyword))
}

export function filterWorkspaces<T extends WorkspaceFilterable>(items: T[], filter: WorkspaceFilter): T[] {
  return items.filter((item) => matchesWorkspace(item, filter))
}

/** The clusters a filter offers, each with the one visible label the console shows. */
export function clusterOptions(items: WorkspaceFilterable[]): Array<{ value: string; label: string }> {
  const seen = new Map<string, string>()
  for (const item of items) if (item.cluster && !seen.has(item.cluster)) seen.set(item.cluster, item.clusterLabel || item.cluster)
  return [...seen].map(([value, label]) => ({ value, label }))
}

/**
 * Reads a quota's used/hard pair for one key.
 * A missing key means "no limit", which must not render as a zero.
 */
export function quotaPair(quota: KubeResource | undefined, key: string): { used: number; hard: number } | null {
  if (!quota) return null
  const used = Number(((quota.status as Record<string, any> | undefined)?.used || {})[key])
  const hard = Number(((quota.spec as Record<string, any> | undefined)?.hard || {})[key])
  if (!Number.isFinite(hard) || hard <= 0) return null
  return { used: Number.isFinite(used) ? used : 0, hard }
}
