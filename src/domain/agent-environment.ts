import type { AIEnvironmentState } from '@/api/agent-environment'

/** The lifetime value the agentenv API reads as "no practical time limit". */
export const UNLIMITED_TTL_SECONDS = -1

export const AI_ENVIRONMENT_TTL_OPTIONS = [
  { seconds: 2 * 3600, label: '2 小时' },
  { seconds: 4 * 3600, label: '4 小时' },
  { seconds: 8 * 3600, label: '8 小时' },
  { seconds: 24 * 3600, label: '24 小时' },
  { seconds: 7 * 24 * 3600, label: '7 天' },
  { seconds: UNLIMITED_TTL_SECONDS, label: '不限制' },
] as const

/** The lifetime choices the platform permits. */
export function aiEnvironmentTtlChoices(maxSeconds: number, unlimitedAllowed: boolean): Array<{ seconds: number; label: string }> {
  const allowed = AI_ENVIRONMENT_TTL_OPTIONS.filter((choice) =>
    choice.seconds === UNLIMITED_TTL_SECONDS ? unlimitedAllowed : choice.seconds <= maxSeconds,
  )
  if (allowed.length) return [...allowed]
  const minutes = Math.max(1, Math.floor(maxSeconds / 60))
  return [{ seconds: minutes * 60, label: `${minutes} 分钟` }]
}

/** The state the console shows for an AI working environment record. */
export const AI_ENVIRONMENT_STATE_LABEL: Record<AIEnvironmentState, string> = {
  preparing: '准备中',
  ready: '可用',
  cleanup_pending: '待清理',
  failed: '失败',
  stopped: '已停用',
}

/** The semantic tone for each environment state. */
export const AI_ENVIRONMENT_STATE_TONE: Record<AIEnvironmentState, 'warning' | 'success' | 'danger' | 'neutral'> = {
  preparing: 'warning',
  ready: 'success',
  cleanup_pending: 'danger',
  failed: 'danger',
  stopped: 'neutral',
}

export function aiEnvironmentQueryKey(cluster: string, namespace: string) {
  return ['agentenv', 'ai-environments', cluster, namespace] as const
}
