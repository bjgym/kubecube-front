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
import { agentConsolePath, agentGroupDetailPath } from './paths'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from './scope'
import { AgentGuide } from './views/AgentGuide'
import { ApprovalsView } from './views/ApprovalsView'
import { ModificationPoliciesView } from './views/ModificationPoliciesView'
import { ResourceGroupsView } from './views/ResourceGroupsView'

export type { AgentTab } from '@/domain/agent-navigation'
export type { AgentScope } from './scope'

/**
 * 智能体申请中心.
 *
 * Three tabs tell one story: a resource group owns its members, default read
 * scope and sessions; approvals is where requests are decided; policies holds
 * the administrator guardrails. Extra authorizations and the default-approval
 * policy belong to the session object that holds them, so they are managed
 * from that session rather than from a top-level tab.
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
  const reviewerOnly = Boolean(auth.identities?.reviewer && !manager)
  const tabs = AGENT_TAB_OPTIONS.filter((option) => agentTabsFor(auth.identities, { restricted }).includes(option.value))
  const activeTab = agentTabFromSearch(search, auth.identities, { restricted })
  const approvalKind = agentApprovalFromSearch(search, auth.identities)
  const approvalKinds = agentApprovalKindsFor(auth.identities)
  // A grain workspace has no authorization or approval queue. A bookmark that
  // still names one keeps its URL but opens an unsupported notice instead of
  // calling a read the backend would refuse.
  const grainUnsupportedTab = restricted ? agentGrainUnsupportedTab(search) : null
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
    queryKey: agentGroupsQueryKey(scope),
    queryFn: () => listGroupsForScope(api, scope),
    enabled: clusterReady && activeTab === 'groups' && !legacySessions && !grainUnsupportedTab,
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
        ...(tab === 'approvals' ? {} : { request: null }),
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
              ? '把要交给 AI 读取的资源圈进资源组，为只读会话签发接入配置；受限工作空间不提供权限申请与审批。'
              : manager
                ? '把要交给 AI 读取的资源圈进资源组，为会话签发接入配置；AI 的权限申请、变更单与修改申请在「审批」处理，默认审批组员与允许工具保存在各会话的「审批策略」中（新建、克隆或重建时可继承），管理员保护策略在「策略」中管理。'
                : reviewerOnly
                  ? '查看并处理 AI 提交的权限申请；审批人账号不参与修改申请的审批。'
                  : '查看并处理你的 AI 会话提交的修改申请：所有者先同意，目标范围管理员完成最终审批，最后一位审批人立即执行一次绑定修改。默认审批组员、允许工具与决策时限可在资源组的会话行点击「审批策略」按会话配置，新建、克隆或重建会话时也可继承已有会话的策略。'}
            {clusterReady ? (
              <>
                {' '}
                当前范围 <Typography.Text code>{scope.cluster}</Typography.Text>
                <span className="text-ink-weak"> / </span>
                {allNamespaces ? (
                  <>
                    <Typography.Text strong>全部空间</Typography.Text>
                    。资源组会列出当前范围的全部空间；新建前请先选择空间。
                  </>
                ) : scope.namespace ? (
                  <>
                    <Typography.Text code>{scope.namespace}</Typography.Text>。
                  </>
                ) : (
                  '未选择空间。'
                )}
              </>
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
      {restricted ? <AgentGrainNotice cluster={scope.cluster} namespace={scope.namespace} /> : null}
      {grainUnsupportedTab ? (
        <AgentGrainUnsupportedTabNotice
          tab={grainUnsupportedTab === 'policies' ? 'policies' : 'approvals'}
          onBackToGroups={() => navigate(agentConsolePath(search, { tab: 'groups', approval: null, request: null }))}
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
          {clusterReady && activeTab === 'groups' ? (
            <>
              {manager ? (
                <AgentGuide
                  groups={groups.data?.items}
                  restricted={restricted}
                  createDisabled={!scope.namespace}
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
          {!restricted && activeTab === 'approvals' && (!workspaceRequested || scopeReady || workspaceReady) ? (
            <ApprovalsView
              api={api}
              kind={approvalKind}
              kinds={approvalKinds}
              onKindChange={(kind) => navigate(agentConsolePath(search, { tab: 'approvals', approval: kind, request: null }))}
              search={search}
              onSearchChange={(request) =>
                navigate(
                  agentConsolePath(search, {
                    tab: 'approvals',
                    approval: 'modification',
                    request: request ? agentRequestQuery(request.namespace, request.name) : null,
                  }),
                )
              }
              identities={auth.identities}
            />
          ) : null}
          {!restricted && activeTab === 'policies' ? (
            <ModificationPoliciesView api={api} identities={auth.identities} tenant={scope.tenant} project={scope.project} />
          ) : null}
        </>
      )}
    </section>
  )
}
