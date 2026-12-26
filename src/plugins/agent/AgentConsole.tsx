import { useQuery } from '@tanstack/react-query'
import { Alert, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { LoadingState } from '@/shell/components/feedback.tsx'
import { useAuthState } from '@/shell/auth-service'
import type { ResourceGroup } from '@/types/agent'
import {
  agentApprovalFromSearch,
  agentApprovalKindsFor,
  agentGrainUnsupportedTab,
  agentGroupFromSearch,
  agentRequestQuery,
  agentSearchWith,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsCluster,
  isAgentManager,
  type AgentTab,
} from '@/domain/agent-navigation'
import { AgentGrainNotice, AgentGrainUnsupportedTabNotice } from './GrainNotice'
import { agentConsolePath, agentGroupDetailPath, agentTabPath } from './paths'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from './scope'
import { AgentGuide } from './views/AgentGuide'
import { ApprovalsView } from './views/ApprovalsView'
import { ChangeApprovalPolicyView } from './views/ChangeApprovalPolicyView'
import { ResourceGroupsView } from './views/ResourceGroupsView'
import { SessionsManagementView } from './views/SessionsManagementView'

export type { AgentTab } from '@/domain/agent-navigation'
export type { AgentScope } from './scope'

/**
 * 智能体申请中心.
 *
 * Three sidebar entries tell one story: a resource group owns its members,
 * default read scope and sessions; approvals is where requests are decided;
 * policies holds the administrator guardrails. Extra authorizations and the
 * default-approval policy belong to the session object that holds them, so
 * they are managed from that session rather than from a top-level surface.
 */
export function AgentConsole({
  api,
  scope,
  search = '',
  surface,
  onNavigate,
  restricted = false,
  scopeReady = true,
}: {
  api: AgentApi
  scope: AgentScope
  /** The current query string; approval and request selection are URL state. */
  search?: string
  /** The surface the active sidebar entry names; the root page falls back to the query. */
  surface?: AgentTab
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
  const reviewerOnly = Boolean(auth.identities?.reviewer && !manager)
  const allowedTabs = agentTabsFor(auth.identities, { restricted })
  const activeTab = surface && allowedTabs.includes(surface) ? surface : agentTabFromSearch(search, auth.identities, { restricted })
  const approvalKind = agentApprovalFromSearch(search, auth.identities)
  const approvalKinds = agentApprovalKindsFor(auth.identities)
  // A grain workspace has no authorization or approval queue. A bookmark that
  // still names one keeps its URL but opens an unsupported notice instead of
  // calling a read the backend would refuse.
  const grainUnsupportedTab = restricted ? (surface ? (surface === 'groups' ? null : surface) : agentGrainUnsupportedTab(search)) : null
  const clusterReady = Boolean(scope.cluster)
  const allNamespaces = agentListsAllNamespaces(scope)
  // The approval queue still waits for a workspace bookmark to finish loading.
  // Under 全部空间 the namespace is empty, so only scopeReady releases it.
  const workspaceReady = clusterReady && Boolean(scope.namespace)
  const [createGroupOpen, setCreateGroupOpen] = useState(false)
  const navigate = useCallback(
    (path: string) => {
      if (onNavigate) {
        onNavigate(path)
        return
      }
      // A console rendered without a router (a component test, for instance) can
      // still navigate through the browser's History API.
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
    !surface && !grainUnsupportedTab && Boolean(legacyGroup) && (!requestedTab || requestedTab === 'groups' || requestedTab === 'sessions')
  const legacyNamespace = rawParams.get('namespace') || scope.namespace
  useEffect(() => {
    if (!legacySessions) return
    if (legacyGroup && legacyNamespace) {
      navigate(agentGroupDetailPath(legacyNamespace, legacyGroup, agentSearchWith(search, { tab: null, group: null })))
    } else {
      navigate(agentTabPath('groups', search, { group: null }))
    }
  }, [legacySessions, legacyGroup, legacyNamespace, search, navigate])

  const groups = useQuery({
    queryKey: agentGroupsQueryKey(scope),
    queryFn: () => listGroupsForScope(api, scope),
    enabled: clusterReady && activeTab === 'groups' && !legacySessions && !grainUnsupportedTab,
  })
  const openDetail = (group: ResourceGroup, focus?: string) =>
    navigate(
      agentGroupDetailPath(
        group.metadata.namespace || scope.namespace,
        group.metadata.name,
        agentSearchWith(search, { focus: focus || null }),
      ),
    )
  // A legacy /control/agent bookmark keeps its root path while its query
  // changes, so opening a record never remounts the surface that owns its
  // local action state. A sidebar surface keeps its own path.
  const navigateWithinSurface = (tab: AgentTab, updates: Record<string, string | null | undefined>) => {
    navigate(surface ? agentTabPath(tab, search, updates) : agentConsolePath(search, { tab, ...updates }))
  }

  if (legacySessions) return <LoadingState text="正在打开资源组" />

  const descriptions: Record<AgentTab, string> = {
    groups: '用资源组限定 AI 可读取的对象范围。',
    policies: '按部署环境配置变更单的审批人数。',
    sessions: manager
      ? '创建租户级、项目级或资源组级会话，配置权限并签发接入配置。'
      : '创建并接入自己的会话，配置默认审批、资源类型规则与具体资源例外。',
    approvals: reviewerOnly
      ? '查看并处理 AI 提交的权限申请。审批人账号不参与修改申请的审批。'
      : manager
        ? '按类型查看申请。要调整默认审批方式，请前往资源组详情，在会话行选择「审批策略」。'
        : '查看并处理自己的 AI 会话提交的修改申请。',
  }

  return (
    <section className="min-w-0 [overflow-wrap:anywhere]" data-testid="agent-console">
      <PageHeader
        title="智能体申请中心"
        description={
          <>
            {restricted ? '在资源组内创建只读会话，签发 AI 接入配置。' : descriptions[activeTab]}
            {clusterReady ? (
              <span className="mt-1 block">
                当前范围{' '}
                <Typography.Text className="inline-block max-w-full" code>
                  {scope.cluster}
                </Typography.Text>
                <span className="text-ink-weak"> / </span>
                {allNamespaces ? (
                  <>
                    <Typography.Text strong>全部空间</Typography.Text>
                    。资源组会列出当前范围的全部空间；新建前请先选择空间。
                  </>
                ) : scope.namespace ? (
                  <Typography.Text className="inline-block max-w-full" code>
                    {scope.namespace}
                  </Typography.Text>
                ) : (
                  '未选择空间。'
                )}
              </span>
            ) : restricted ? (
              ' 资源组与只读会话需要先在页面顶部选择集群。'
            ) : manager ? (
              ' 资源组需要先在页面顶部选择集群；审批与策略可直接查看。'
            ) : reviewerOnly ? (
              ' 权限申请可直接查看，无需先选择集群。'
            ) : (
              ' 修改申请可直接查看，无需先选择集群；资源组与会话审批策略需要先选择集群。'
            )}
          </>
        }
      />
      {restricted && !grainUnsupportedTab ? <AgentGrainNotice /> : null}
      {grainUnsupportedTab ? (
        <AgentGrainUnsupportedTabNotice
          tab={grainUnsupportedTab === 'sessions' ? 'sessions' : grainUnsupportedTab === 'policies' ? 'policies' : 'approvals'}
          onBackToGroups={() => navigate(agentTabPath('groups', search, { approval: null, request: null }))}
        />
      ) : (
        <>
          {!clusterReady && agentTabNeedsCluster(activeTab) ? (
            <Alert
              type="warning"
              showIcon
              title="请先选择集群"
              description={
                restricted
                  ? '资源组与只读会话需要先在页面顶部的范围选择器中选择集群；选择后可查看该空间或全部空间。'
                  : manager
                    ? '资源组需要先在页面顶部的范围选择器中选择集群；选择后可查看该空间或全部空间；审批与策略可直接查看。'
                    : '资源组与会话审批策略需要先在页面顶部的范围选择器中选择集群；修改申请可直接查看。'
              }
            />
          ) : null}
          {activeTab === 'sessions' ? (
            <SessionsManagementView
              key={[rawParams.get('session'), rawParams.get('sessionUID')].join('/')}
              api={api}
              scope={{ ...scope, restricted }}
              filterGroup={
                rawParams.get('group')
                  ? { name: rawParams.get('group') || '', namespace: rawParams.get('namespace') || scope.namespace }
                  : undefined
              }
              onNavigate={navigate}
            />
          ) : null}
          {clusterReady && activeTab === 'groups' ? (
            <>
              {manager ? (
                <AgentGuide
                  groups={groups.data?.items}
                  restricted={restricted}
                  createDisabled={!scope.namespace}
                  onCreateGroup={() => setCreateGroupOpen(true)}
                  onOpenGroup={(group) => openDetail(group, group.status?.phase === 'Ready' ? 'sessions' : 'members')}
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
          {!restricted && activeTab === 'approvals' && (!workspaceRequested || scopeReady || workspaceReady) ? (
            <ApprovalsView
              api={api}
              kind={approvalKind}
              kinds={approvalKinds}
              onKindChange={(kind) => navigateWithinSurface('approvals', { approval: kind, request: null })}
              search={search}
              onSearchChange={(request) =>
                navigateWithinSurface('approvals', {
                  approval: 'modification',
                  request: request ? agentRequestQuery(request.namespace, request.name) : null,
                })
              }
              identities={auth.identities}
            />
          ) : null}
          {!restricted && activeTab === 'policies' ? <ChangeApprovalPolicyView api={api} identities={auth.identities} /> : null}
        </>
      )}
    </section>
  )
}
