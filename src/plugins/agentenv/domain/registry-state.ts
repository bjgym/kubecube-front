import type { BuiltinRegistryStatus } from './types'

export function registryState(status?: BuiltinRegistryStatus, queryFailed = false) {
  if (queryFailed) return '查询失败'
  if (!status) return '状态未知'
  if (!status.builtin_enabled) return '未启用'
  if (status.failure) return '启用失败'
  return status.ready ? '已就绪' : '启用中'
}
