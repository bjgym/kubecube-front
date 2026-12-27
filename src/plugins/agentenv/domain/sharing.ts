import type { AgentEnvScope } from './context'
import type { MiddlewareInstance, EnvironmentSQLScript } from './types'
export function sharedReason(item: MiddlewareInstance | undefined, scope: AgentEnvScope) {
  if (!item) return '实例不存在或无权访问'
  if (item.owner_env_id) return '环境专用实例'
  if (!item.shareable) return '私有实例'
  if (item.status !== 'running') return '实例未运行'
  if (item.cluster !== scope.cluster) return '不在当前集群'
  if (item.share_scope !== 'cluster' && item.tenant && item.tenant !== scope.tenant) return '不在当前租户'
  if (item.share_scope === 'project' && (!item.project || item.project !== scope.project)) return '不在当前项目'
  return ''
}
export function sharedOptions(items: MiddlewareInstance[], scope: AgentEnvScope) {
  return items.map((item) => {
    const reason = sharedReason(item, scope)
    return {
      value: item.id,
      label: [item.name, item.namespace, item.template_name, reason].filter(Boolean).join(' · '),
      disabled: Boolean(reason),
    }
  })
}
export function sharedPresetOptions(items: MiddlewareInstance[], scope: AgentEnvScope) {
  return sharedOptions(
    items.filter((item) => !item.owner_env_id && item.shareable && item.status !== 'deleted'),
    scope,
  )
}
export function validateSQL(items: EnvironmentSQLScript[], aliases: string[]) {
  if (!Array.isArray(items)) throw new Error('初始化 SQL 必须是数组')
  return items.flatMap((row, index) => {
    const alias = typeof row?.alias === 'string' ? row.alias.trim() : ''
    const script = typeof row?.script === 'string' ? row.script.trim() : ''
    if (
      !alias &&
      !script &&
      row &&
      typeof row === 'object' &&
      Object.keys(row).every((k) => k === 'alias' || k === 'script') &&
      (!row.alias || typeof row.alias === 'string') &&
      (!row.script || typeof row.script === 'string')
    )
      return []
    if (!alias || !aliases.includes(alias) || !script) throw new Error(`第 ${index + 1} 行 SQL 需要已配置的中间件别名和完整脚本`)
    return [{ alias, script: row.script }]
  })
}
export function mergeKeys(global: string, service: string) {
  try {
    const a = JSON.parse(global || '{}'),
      b = JSON.parse(service || '{}')
    return (
      Object.keys({ ...a, ...b })
        .map((key) => key + (key in b ? (key in a ? '（服务覆盖全局）' : '（服务）') : '（全局）'))
        .join('、') || '无'
    )
  } catch {
    return '请先修正 JSON'
  }
}
