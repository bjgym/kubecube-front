import { msg } from '@/shell/i18n/messages'
import type { AIEnvironmentState } from '@/api/agent-environment'

/** The lifetime value the agentenv API reads as "no practical time limit". */
export const UNLIMITED_TTL_SECONDS = -1

export const AI_ENVIRONMENT_TTL_OPTIONS = [
  {
    seconds: 2 * 3600,
    get label() {
      return msg('2 小时')
    },
  },
  {
    seconds: 4 * 3600,
    get label() {
      return msg('4 小时')
    },
  },
  {
    seconds: 8 * 3600,
    get label() {
      return msg('8 小时')
    },
  },
  {
    seconds: 24 * 3600,
    get label() {
      return msg('24 小时')
    },
  },
  {
    seconds: 7 * 24 * 3600,
    get label() {
      return msg('7 天')
    },
  },
  {
    seconds: UNLIMITED_TTL_SECONDS,
    get label() {
      return msg('不限制')
    },
  },
] as const

/** The lifetime choices the platform permits. */
export function aiEnvironmentTtlChoices(maxSeconds: number, unlimitedAllowed: boolean): Array<{ seconds: number; label: string }> {
  const allowed = AI_ENVIRONMENT_TTL_OPTIONS.filter((choice) =>
    choice.seconds === UNLIMITED_TTL_SECONDS ? unlimitedAllowed : choice.seconds <= maxSeconds,
  )
  if (allowed.length) return [...allowed]
  const minutes = Math.max(1, Math.floor(maxSeconds / 60))
  return [{ seconds: minutes * 60, label: msg('{{0}} 分钟', minutes) }]
}

/** The state the console shows for an AI working environment record. */
export const AI_ENVIRONMENT_STATE_LABEL: Record<AIEnvironmentState, string> = {
  get preparing() {
    return msg('准备中')
  },
  get ready() {
    return msg('可用')
  },
  get cleanup_pending() {
    return msg('待清理')
  },
  get failed() {
    return msg('失败')
  },
  get stopped() {
    return msg('已停用')
  },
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
