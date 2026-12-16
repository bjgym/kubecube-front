import { useQuery } from '@tanstack/react-query'
import { Alert, Segmented, Select, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { LoadingState } from '@/shell/components/feedback.tsx'
import { useAuthState } from '@/shell/auth-service'
import type { ResourceGroup } from '@/types/agent'
import {
  AGENT_TAB_OPTIONS,
  agentApprovalFromSearch,
  agentGrainUnsupportedTab,
  agentGroupFromSearch,
  agentSearchWith,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsWorkspace,
  isAgentManager,
  type AgentTab,
} from '@/domain/agent-navigation'
import { AgentGrainNotice, AgentGrainUnsupportedTabNotice } from './GrainNotice'
import { agentConsolePath, agentGroupDetailPath } from './paths'
import { AgentGuide } from './views/AgentGuide'
import { ApprovalsView } from './views/ApprovalsView'
import { PermissionsView } from './views/PermissionsView'
import { ResourceGroupsView } from './views/ResourceGroupsView'

export type { AgentTab } from '@/domain/agent-navigation'

/** The workspace the centre acts on: the selected cluster and namespace, plus
 * the lists the create dialogs offer. They come from ScopeService so an operator
 * creates groups where they are actually working. */
export interface AgentScope {
  cluster: string
  namespace: string
  clusters: Array<{ value: string; label: string; disabled?: boolean; title?: string }>
  namespaces: string[]
}

/**
 * 智能体申请中心.
 *
 * Three tabs tell one story: a resource group defines what an AI may read, an
 * authorization adds a scope beyond the group, and approvals is where the two
 * kinds of request are decided. Sessions live inside a group's own page next to
 * its members, so creating and connecting an AI does not require finding the
 * right group in another tab first.
 */
export function AgentConsole({
  api,
  scope,
  search = '',
  onNavigate,
  restricted = false,
  scopeReady = true,
}: {
  api: AgentApi
  scope: AgentScope
  /** The current query string; the active tab and selected group are URL state. */
  search?: string
  onNavigate?: (path: string) => void
  /** The current cluster is a namespace-grain member: readonly sessions and groups only. */
  restricted?: boolean
  /**
   * Whether the workspace scope has finished loading. A URL that names a
   * workspace holds the approval queue until this is true, so a grain bookmark
   * cannot read a queue while the current cluster is still unknown and the
   * grain flag is not yet set. A bare `/control/agent` (a reviewer without a
   * workspace) keeps rendering its queue immediately as before.
   */
  scopeReady?: boolean
}) {
  const auth = useAuthState()
  const manager = isAgentManager(auth.identities)
  const tabs = AGENT_TAB_OPTIONS.filter((option) => agentTabsFor(auth.identities, { restricted }).includes(option.value))
  const activeTab = agentTabFromSearch(search, auth.identities, { restricted })
  const approvalKind = agentApprovalFromSearch(search, auth.identities)
  // A grain workspace has no authorization or approval queue. A bookmark that
  // still names one keeps its URL but opens an unsupported notice instead of
  // calling a read the backend would refuse.
  const grainUnsupportedTab = restricted ? agentGrainUnsupportedTab(search) : null
  const workspaceReady = Boolean(scope.cluster && scope.namespace)
  const [createGroupOpen, setCreateGroupOpen] = useState(false)
  const navigate = useCallback(
    (path: string) => {
      if (onNavigate) {
        onNavigate(path)
        return
      }
      // A console rendered without a router (a component test, for instance) can
      // still change tabs through the browser's History API.
      window.history.pushState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    },
    [onNavigate],
  )

  // The old sessions tab named its group in the query. Sessions now live on the
  // group's own page, so an old bookmark opens that page instead of a dead tab.
  const rawParams = new URLSearchParams(search.replace(/^\?/, ''))
  const requestedTab = rawParams.get('tab')
  const legacyGroup = agentGroupFromSearch(search)
  const workspaceRequested = Boolean(rawParams.get('cluster') || rawParams.get('namespace'))
  const legacySessions =
    !grainUnsupportedTab && (requestedTab === 'sessions' || (Boolean(legacyGroup) && (!requestedTab || requestedTab === 'groups')))
  const legacyNamespace = rawParams.get('namespace') || scope.namespace
  useEffect(() => {
    if (!legacySessions) return
    if (legacyGroup && legacyNamespace) {
      navigate(agentGroupDetailPath(legacyNamespace, legacyGroup, agentSearchWith(search, { tab: null, group: null })))
    } else {
      navigate(agentConsolePath(search, { tab: 'groups', group: null }))
    }
  }, [legacySessions, legacyGroup, legacyNamespace, search, navigate])

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.cluster, scope.namespace],
    queryFn: () => api.listResourceGroups(scope.namespace, scope.cluster),
    enabled: workspaceReady && activeTab === 'groups' && !legacySessions && !grainUnsupportedTab,
  })
  const openDetail = (group: ResourceGroup) =>
    navigate(agentGroupDetailPath(group.metadata.namespace || scope.namespace, group.metadata.name, search))
  const selectTab = (tab: AgentTab) => {
    setCreateGroupOpen(false)
    navigate(
      agentConsolePath(search, {
        tab,
        group: null,
        ...(tab === 'approvals' ? { approval: approvalKind } : { approval: null }),
      }),
    )
  }

  if (legacySessions) return <LoadingState text="正在打开资源组" />

  return (
    <section data-testid="agent-console">
      <PageHeader
        title="智能体申请中心"
        description={
          <>
            {restricted
              ? '把要交给 AI 读取的资源圈进资源组，为只读会话签发接入配置；受限工作空间不提供手动授权、权限申请与审批。'
              : '把要交给 AI 读取的资源圈进资源组，为会话签发接入配置，并在这里审批 AI 的额外权限申请和沙箱变更。'}
            {workspaceReady ? (
              <>
                {' '}
                当前工作空间 <Typography.Text code>{scope.cluster}</Typography.Text>
                <span className="text-ink-weak"> / </span>
                <Typography.Text code>{scope.namespace}</Typography.Text>。
              </>
            ) : restricted ? (
              ' 资源组与只读会话需要先在页面顶部选择集群与命名空间。'
            ) : (
              ' 资源组与授权需要先在页面顶部选择集群与命名空间；审批可直接查看。'
            )}
          </>
        }
      />
      {restricted ? <AgentGrainNotice cluster={scope.cluster} namespace={scope.namespace} /> : null}
      {grainUnsupportedTab ? (
        <AgentGrainUnsupportedTabNotice
          tab={grainUnsupportedTab}
          onBackToGroups={() => navigate(agentConsolePath(search, { tab: 'groups', approval: null }))}
        />
      ) : (
        <>
          <div className="hidden sm:block" data-testid="agent-tabs-desktop">
            <Segmented block value={activeTab} options={tabs} onChange={(value) => selectTab(value as AgentTab)} className="mb-4" />
          </div>
          <div className="sm:hidden" data-testid="agent-tabs-mobile">
            <Select
              aria-label="智能体申请中心页签"
              className="mb-4 w-full"
              value={activeTab}
              options={tabs}
              onChange={(value) => selectTab(value as AgentTab)}
            />
          </div>
          {!workspaceReady && agentTabNeedsWorkspace(activeTab) ? (
            <Alert
              type="warning"
              showIcon
              title="请先选择集群与命名空间"
              description={
                restricted
                  ? '资源组与只读会话在当前工作空间内创建和读取；请用页面顶部的范围选择器指定集群和命名空间。'
                  : '资源组与授权在当前工作空间内创建和读取；请用页面顶部的范围选择器指定集群和命名空间。'
              }
            />
          ) : null}
          {workspaceReady && activeTab === 'groups' ? (
            <>
              {manager ? (
                <AgentGuide
                  groups={groups.data?.items}
                  restricted={restricted}
                  onCreateGroup={() => setCreateGroupOpen(true)}
                  onOpenGroup={openDetail}
                />
              ) : null}
              <ResourceGroupsView
                api={api}
                scope={scope}
                restricted={restricted}
                onOpenDetail={openDetail}
                createOpen={createGroupOpen}
                onCreateOpenChange={setCreateGroupOpen}
              />
            </>
          ) : null}
          {!restricted && workspaceReady && activeTab === 'permissions' ? <PermissionsView api={api} scope={scope} /> : null}
          {!restricted && activeTab === 'approvals' && (!workspaceRequested || scopeReady || workspaceReady) ? (
            <ApprovalsView
              api={api}
              kind={approvalKind}
              onKindChange={(kind) => navigate(agentConsolePath(search, { tab: 'approvals', approval: kind }))}
              showChangeRequests={manager}
            />
          ) : null}
        </>
      )}
    </section>
  )
}
