import type { AIEnvironmentState } from '@/api/agent-environment'

/** The lifetime value the agentenv API reads as "no practical time limit". */
export const UNLIMITED_TTL_SECONDS = -1

/**
 * The lifetimes the AI working environment dialog offers. The card resolves
 * the platform and group bounds before showing them, so a group with a shorter
 * maxSessionTTL drops the longer bounded choices and keeps "不限制" only when
 * the group does not set that cap.
 */
export const AI_ENVIRONMENT_TTL_OPTIONS = [
  { seconds: 2 * 3600, label: '2 小时' },
  { seconds: 4 * 3600, label: '4 小时' },
  { seconds: 8 * 3600, label: '8 小时' },
  { seconds: 24 * 3600, label: '24 小时' },
  { seconds: UNLIMITED_TTL_SECONDS, label: '不限制' },
] as const

/** The lifetime choices one group's options answer permits. */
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
  failed: '失败',
  stopped: '已停用',
}

/** The semantic tone for each environment state. */
export const AI_ENVIRONMENT_STATE_TONE: Record<AIEnvironmentState, 'warning' | 'success' | 'danger' | 'neutral'> = {
  preparing: 'warning',
  ready: 'success',
  failed: 'danger',
  stopped: 'neutral',
}

export const AI_ENVIRONMENT_PRESET_LABEL: Record<string, string> = {
  analyze: '只读分析',
  sandbox: '试用副本试改',
}

export const AI_ENVIRONMENT_PRESET_DESCRIPTION: Record<string, string> = {
  analyze: 'AI 可以查看本应用的资源、日志和事件，不能修改。',
  sandbox: 'AI 可在隔离的试用副本中修改、验证和运行命令，不会改动正式环境。',
}

/** Query key shared by every reader of one group's AI environment record. */
export function aiEnvironmentQueryKey(groupUID: string): readonly ['agent', 'ai-environment', string] {
  return ['agent', 'ai-environment', groupUID] as const
}
