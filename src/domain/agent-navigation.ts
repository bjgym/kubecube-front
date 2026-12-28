import { msg } from '@/shell/i18n/messages'
import type { RoleIdentities } from '@/types/api'

export type AgentTab = 'sessions' | 'groups' | 'approvals' | 'policies'

/**
 * The queues inside 审批.
 *
 * Session owners can act on their own read and modification requests. Only managers
 * also see change requests. Dedicated reviewers handle forwarded reads.
 */
export type AgentApprovalKind = 'permission' | 'change' | 'modification'

export interface AgentTabOption {
  value: AgentTab
  label: string
}

export interface AgentTabOptions {
  /** Namespace-grain workspaces support groups and read-only sessions. */
  restricted?: boolean
}

export const AGENT_TAB_OPTIONS: readonly AgentTabOption[] = [
  {
    value: 'sessions',
    get label() {
      return msg('会话管理')
    },
  },
  {
    value: 'groups',
    get label() {
      return msg('资源组')
    },
  },
  {
    value: 'approvals',
    get label() {
      return msg('审批')
    },
  },
  {
    value: 'policies',
    get label() {
      return msg('策略')
    },
  },
]

const ALL_TABS: AgentTab[] = AGENT_TAB_OPTIONS.map((option) => option.value)
const GRAIN_TABS: AgentTab[] = ['sessions', 'groups']

export function isAgentManager(identities: RoleIdentities | undefined): boolean {
  return Boolean(identities?.platformAdmin || identities?.tenantAdmin || identities?.projectAdmin)
}

/**
 * The tabs this identity may open. A manager administers groups, approvals and
 * administrator guardrail policies. An ordinary account still owns sessions,
 * so it reaches its groups and both personal queues. A reviewer-only account
 * lands on the permission queue and may also own sessions in another scope.
 */
export function agentTabsFor(identities: RoleIdentities | undefined, options: AgentTabOptions = {}): AgentTab[] {
  if (options.restricted) return identities?.reviewer && !isAgentManager(identities) ? ['groups'] : GRAIN_TABS
  if (!identities) return ALL_TABS
  if (isAgentManager(identities)) return ALL_TABS
  if (identities?.reviewer) return ['approvals']
  return ['sessions', 'groups', 'approvals']
}

/** The tab to open when the URL names none, or names one this identity cannot use. */
export function agentDefaultTab(identities: RoleIdentities | undefined, options: AgentTabOptions = {}): AgentTab {
  if (options.restricted) return 'groups'
  if (identities?.reviewer && !isAgentManager(identities)) return 'approvals'
  return 'sessions'
}

/**
 * The active tab from `?tab=`, restricted to what the identity may open.
 *
 * Legacy values keep working: `permissions` now lives on the group and session
 * pages and maps to the group list. `changes`
 * and `requests` are the two queues inside 审批. The removed policy pane's
 * bookmarks (`?tab=policies`, or 审批's old `approval=policy`) map to 策略 when
 * the identity may open it.
 */
export function agentTabFromSearch(search: string, identities: RoleIdentities | undefined, options: AgentTabOptions = {}): AgentTab {
  const allowed = agentTabsFor(identities, options)
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  const requested = params.get('tab')
  const approval = params.get('approval')
  const translated =
    requested === 'permissions'
      ? 'groups'
      : requested === 'changes' || requested === 'requests'
        ? 'approvals'
        : requested === 'policy' || ((!requested || requested === 'approvals') && approval === 'policy')
          ? 'policies'
          : requested
  if (translated && (allowed as string[]).includes(translated)) return translated as AgentTab
  // A legacy policy bookmark inside 审批 cannot take a caller to a surface its
  // identity does not own; an ordinary member stays on the queue they named.
  if (translated === 'policies' && requested && (allowed as string[]).includes(requested)) return requested as AgentTab
  const fallback = agentDefaultTab(identities, options)
  return allowed.includes(fallback) ? fallback : (allowed[0] ?? 'groups')
}

/**
 * The tab a URL names that a namespace-grain workspace cannot open, or null.
 *
 * `?tab=approvals` stays in old bookmarks, and the old request/change paths
 * redirect onto it. A removed policy bookmark names 策略. In a grain workspace
 * the console keeps the URL and states the limitation instead of calling an API
 * the backend refuses.
 */
export function agentGrainUnsupportedTab(search: string): 'approvals' | 'policies' | null {
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  const requested = params.get('tab')
  const approval = params.get('approval')
  if (requested === 'policies' || requested === 'policy' || ((!requested || requested === 'approvals') && approval === 'policy')) {
    return 'policies'
  }
  if (requested === 'approvals' || requested === 'changes' || requested === 'requests') return 'approvals'
  return null
}

/** The approval panes this identity may open, in display order. */
export function agentApprovalKindsFor(identities: RoleIdentities | undefined): AgentApprovalKind[] {
  if (isAgentManager(identities)) return ['permission', 'change', 'modification']
  if (identities?.reviewer) return ['permission', 'modification']
  return ['modification', 'permission']
}

/** Which approval pane is open inside 审批. */
export function agentApprovalFromSearch(search: string, identities: RoleIdentities | undefined): AgentApprovalKind {
  const kinds = agentApprovalKindsFor(identities)
  const fallback = kinds[0]
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  const requested = params.get('approval')
  if (requested === 'change' || params.get('tab') === 'changes') {
    return kinds.includes('change') ? 'change' : fallback
  }
  if (params.get('tab') === 'requests') return 'permission'
  if (requested === 'permission' || requested === 'modification') {
    if (kinds.includes(requested)) return requested
  }
  return fallback
}

/** The selected resource group from `?group=`. */
export function agentGroupFromSearch(search: string): string {
  return new URLSearchParams(search.replace(/^\?/, '')).get('group') || ''
}

/** The request a deep link names, as `namespace/name`, or null when malformed. */
export function agentRequestFromSearch(search: string): { namespace: string; name: string } | null {
  const raw = new URLSearchParams(search.replace(/^\?/, '')).get('request') || ''
  const slash = raw.indexOf('/')
  if (slash <= 0 || slash === raw.length - 1) return null
  return { namespace: raw.slice(0, slash), name: raw.slice(slash + 1) }
}

/** The canonical `request` query value for one record. */
export function agentRequestQuery(namespace: string, name: string): string {
  return `${namespace}/${name}`
}

/**
 * Rewrites named query keys while keeping the rest of the query intact.
 *
 * The four scope keys are part of the query, so a tab switch builds on the
 * current search rather than replacing it: changing a tab must not drop the
 * workspace.
 */
export function agentSearchWith(search: string, updates: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === '') params.delete(key)
    else params.set(key, value)
  }
  const next = params.toString()
  return next ? `?${next}` : ''
}

/** Whether a tab needs a cluster selected in the workspace. */
export function agentTabNeedsCluster(tab: AgentTab): boolean {
  return tab === 'groups'
}
