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

/**
 * The resource group named by a deep link from the resource group detail page.
 *
 * The link carries only where the group lives — cluster, namespace and name —
 * and never its UID. A UID in a URL would be a claim the console cannot check:
 * the group's real UID is what the backend authorizes against, so the console
 * reads it from the server with the current account's own credential and uses
 * the server's answer. A query that names no group, or names a partial one, is
 * not a deep link.
 */
export interface AgentEnvGroupLink {
  cluster: string
  namespace: string
  name: string
}

/** The deep-link parameters: the group's location, never its identity. */
export const AGENTENV_GROUP_QUERY_KEYS = ['groupCluster', 'groupNamespace', 'groupName'] as const

/**
 * Reads a resource group deep link out of a page query. Every part is required
 * together; a partial link is ignored rather than guessed at, because a missing
 * namespace or cluster would silently widen the request to whatever scope the
 * workspace happens to hold.
 */
export function agentEnvGroupLink(search: string, fallbackCluster = ''): AgentEnvGroupLink | null {
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  const namespace = (params.get('groupNamespace') || '').trim()
  const name = (params.get('groupName') || '').trim()
  const cluster = (params.get('groupCluster') || fallbackCluster || '').trim()
  if (!namespace || !name || !cluster) return null
  return { cluster, namespace, name }
}

/**
 * The UID a deep link may use.
 *
 * It is the UID the server answered for the group the link named, and only when
 * that answer is the same group: a response for another namespace or name is a
 * mismatch and is not usable. This is the single place the console decides which
 * UID it will act with, so a UID typed into a URL can never be one.
 */
export function linkedGroupUID(
  link: AgentEnvGroupLink | null,
  group: { metadata?: { uid?: string; namespace?: string; name?: string }; status?: { groupUID?: string } } | null | undefined,
): string {
  if (!link || !group?.metadata) return ''
  if (group.metadata.namespace !== link.namespace || group.metadata.name !== link.name) return ''
  return (group.metadata.uid || group.status?.groupUID || '').trim()
}

/**
 * The query that carries a resource group deep link, without any of the scope
 * keys. The console keeps the workspace scope exactly as it is: a link from a
 * group's own page names that group's cluster and namespace for the single-group
 * read, and nothing here changes what the operator selected.
 */
export function agentEnvGroupLinkQuery(link: AgentEnvGroupLink): string {
  const params = new URLSearchParams()
  params.set('groupCluster', link.cluster)
  params.set('groupNamespace', link.namespace)
  params.set('groupName', link.name)
  return params.toString()
}
