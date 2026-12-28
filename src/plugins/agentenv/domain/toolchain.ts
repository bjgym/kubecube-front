import { msg } from '@/shell/i18n/messages'
import type { ToolReadiness } from './types'
import type { EnvironmentInstance, ToolSourceTool, ToolchainConfig } from './types'

export type ToolCacheStatus = 'cached' | 'on_demand' | 'missing' | 'unknown'

export function normalizeToolchain(config?: Partial<ToolchainConfig> | null): ToolchainConfig {
  return {
    enabled: Boolean(config?.enabled),
    tools: { ...(config?.tools ?? {}) },
  }
}

export function toolchainEntries(config?: ToolchainConfig | null): Array<{ tool: string; version: string }> {
  return Object.entries(config?.tools ?? {}).map(([tool, version]) => ({ tool, version }))
}

export function toolchainFromEntries(enabled: boolean, entries: Array<{ tool?: string; version?: string }>): ToolchainConfig {
  const tools: Record<string, string> = {}
  for (const entry of entries) {
    const tool = entry.tool?.trim()
    const version = entry.version?.trim()
    if (tool && version) tools[tool] = version
  }
  return { enabled, tools }
}

export function isToolchainBusy(state?: string): boolean {
  return state === 'pending' || state === 'installing'
}

export function toolchainStateLabel(state?: string): string {
  if (state === 'ready') return msg('工具链就绪')
  if (state === 'pending') return msg('等待安装')
  if (state === 'installing') return msg('工具链安装中')
  if (state === 'degraded' || state === 'failed') return msg('工具链初始化异常')
  if (state === 'not_applicable' || state === 'unsupported') return msg('不适用')
  if (state === 'unknown') return msg('状态未知')
  return state || msg('待查询')
}

export function toolchainTone(state?: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (state === 'ready') return 'success'
  if (state === 'pending' || state === 'installing') return 'warning'
  if (state === 'degraded' || state === 'failed') return 'danger'
  if (state === 'not_applicable' || state === 'unsupported') return 'neutral'
  if (state === 'unknown') return 'info'
  return 'neutral'
}

export function toolStateLabel(state?: string): string {
  if (state === 'ready' || state === 'installed') return msg('已安装')
  if (state === 'pending') return msg('等待安装')
  if (state === 'installing') return msg('安装中')
  if (state === 'failed') return msg('安装失败')
  if (state === 'waiting_dependencies' || state === 'waiting') return msg('等待依赖')
  if (state === 'skipped') return msg('已跳过')
  return state || msg('状态未知')
}

export function toolStateTone(state?: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (state === 'ready' || state === 'installed') return 'success'
  if (state === 'pending' || state === 'installing' || state === 'waiting_dependencies' || state === 'waiting') return 'warning'
  if (state === 'failed') return 'danger'
  if (state === 'skipped') return 'neutral'
  return 'info'
}

export function toolSourceEntryStatus(item: ToolSourceTool): ToolCacheStatus {
  const cached = item.cached
  if (
    cached === true ||
    cached === 'true' ||
    item.cache_state === 'cached' ||
    item.cache_status === 'cached' ||
    item.state === 'cached' ||
    item.status === 'cached' ||
    item.preset === true
  ) {
    return 'cached'
  }
  if (
    item.on_demand === true ||
    item.cache_state === 'on_demand' ||
    item.cache_status === 'on_demand' ||
    item.state === 'on_demand' ||
    item.status === 'on_demand' ||
    (typeof item.source === 'string' && item.source.startsWith('upstream'))
  ) {
    return 'on_demand'
  }
  if (
    item.available === false ||
    item.missing === true ||
    cached === false ||
    item.cache_state === 'missing' ||
    item.cache_status === 'missing' ||
    item.state === 'missing' ||
    item.status === 'missing'
  ) {
    return 'missing'
  }
  return 'unknown'
}

export function toolSourceStatusLabel(status: ToolCacheStatus): string {
  if (status === 'cached') return msg('已缓存')
  if (status === 'on_demand') return msg('可回源')
  if (status === 'missing') return msg('离线缺失')
  return msg('状态未知')
}

export function toolSourceStatusTone(status: ToolCacheStatus): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'cached') return 'success'
  if (status === 'on_demand') return 'info'
  if (status === 'missing') return 'danger'
  return 'warning'
}

export function toolSourceSummaries(items: ToolSourceTool[]): Map<string, ToolSourceTool[]> {
  const grouped = new Map<string, ToolSourceTool[]>()
  for (const item of items) {
    const key = `${item.tool}\u0000${item.version}`
    const existing = grouped.get(key) ?? []
    existing.push(item)
    grouped.set(key, existing)
  }
  return grouped
}

export function toolSourceVersions(items: ToolSourceTool[], tool?: string): string[] {
  if (!tool) return []
  return [...new Set(items.filter((item) => item.tool === tool).map((item) => item.version))].sort()
}

export function toolSourceTools(items: ToolSourceTool[]): string[] {
  return [...new Set(items.map((item) => item.tool).filter(Boolean))].sort()
}

export function toolSourceArchs(items: ToolSourceTool[], tool?: string, version?: string): string[] {
  return [
    ...new Set(
      items.filter((item) => item.tool === tool && item.version === version).map((item) => [item.os, item.arch].filter(Boolean).join('/')),
    ),
  ].sort()
}

export function toolSourceAggregateStatus(items: ToolSourceTool[], tool?: string, version?: string): ToolCacheStatus {
  const matched = items.filter((item) => item.tool === tool && item.version === version)
  if (!matched.length) return 'unknown'
  const statuses = matched.map(toolSourceEntryStatus)
  if (statuses.includes('cached')) return 'cached'
  if (statuses.every((status) => status === 'missing')) return 'missing'
  if (statuses.includes('on_demand')) return 'on_demand'
  return 'unknown'
}

export function environmentToolchainState(env: EnvironmentInstance): string | undefined {
  return env.toolchain?.state ?? env.toolchain_state
}

export function environmentToolchainUpdatedAt(env: EnvironmentInstance): string | undefined {
  return env.toolchain?.updated_at ?? env.toolchain?.checked_at ?? env.toolchain_updated_at
}

export function readinessLabel(info?: ToolReadiness) {
  if (!info?.readiness) return ''
  if (info.readiness === 'unavailable') return msg('清单不可读取')
  const label = {
    ready: msg('制品已就绪'),
    partial: msg('制品部分就绪'),
    failed: msg('制品初始化失败'),
    initializing: msg('制品初始化中'),
  }[info.readiness]
  return info.counts?.target ? label + ' ' + info.counts.ready + '/' + info.counts.target : label
}
