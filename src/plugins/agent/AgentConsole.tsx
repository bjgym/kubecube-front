import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Typography } from 'antd'
import { useEffect } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { LoadingState } from '@/shell/components/feedback.tsx'
import { useAuthState } from '@/shell/auth-service'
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
import { agentConsolePath, agentGroupDetailPath, agentGroupSessionsPath, agentTabPath } from './paths'
import { agentListsAllNamespaces, type AgentScope } from './scope'
import { ApprovalsView } from './views/ApprovalsView'
import { ModificationPoliciesView } from './views/ModificationPoliciesView'
import { ChangeApprovalPolicyView } from './views/ChangeApprovalPolicyView'
import { ResourceGroupsView } from './views/ResourceGroupsView'
import { SessionsManagementView } from './views/SessionsManagementView'

export type { AgentTab } from '@/domain/agent-navigation'
export type { AgentScope } from './scope'

export function AgentConsole({
  ctx,
  api,
  scope,
  search = '',
  surface,
  selection,
  restricted = false,
  scopeReady = true,
}: {
  ctx: Context
  api: AgentApi
  scope: AgentScope
  /** The current query string; approval and request selection are URL state. */
  search?: string
  /** The surface the active sidebar entry names; the root page falls back to the query. */
  surface?: AgentTab
  selection?: { namespace: string; name: string }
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
  const msg = useMessage()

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
  const grainUnsupportedTab = restricted
    ? surface
      ? surface === 'policies' || surface === 'approvals'
        ? surface
        : null
      : agentGrainUnsupportedTab(search)
    : null
  const clusterReady = Boolean(scope.cluster)
  const allNamespaces = agentListsAllNamespaces(scope)
  // The approval queue still waits for a workspace bookmark to finish loading.
  // Under 全部空间 the namespace is empty, so only scopeReady releases it.
  const workspaceReady = clusterReady && Boolean(scope.namespace)
  const navigate = (path: string) => void ctx.router.navigate(path, { preserveQuery: false })
  const rawParams = new URLSearchParams(search.replace(/^\?/, ''))
  const requestedTab = rawParams.get('tab')
  const legacyGroup = agentGroupFromSearch(search)
  const workspaceRequested = Boolean(rawParams.get('cluster') || rawParams.get('namespace'))
  // Old root bookmarks used the same group parameter for two different pages.
  const legacyLink =
    !surface && !grainUnsupportedTab && Boolean(legacyGroup) && (!requestedTab || requestedTab === 'groups' || requestedTab === 'sessions')
  const legacyNamespace = rawParams.get('namespace') || scope.namespace
  useEffect(() => {
    if (!legacyLink) return
    const target =
      requestedTab === 'sessions'
        ? agentGroupSessionsPath(search, legacyNamespace, legacyGroup)
        : legacyNamespace
          ? agentGroupDetailPath(legacyNamespace, legacyGroup, agentSearchWith(search, { tab: null, group: null }))
          : agentTabPath('groups', search, { group: null })
    void ctx.router.replace(target, { preserveQuery: false })
  }, [ctx, legacyLink, requestedTab, legacyGroup, legacyNamespace, search])

  // A legacy /control/agent bookmark keeps its root path while its query
  // changes, so opening a record never remounts the surface that owns its
  // local action state. A sidebar surface keeps its own path.
  const navigateWithinSurface = (tab: AgentTab, updates: Record<string, string | null | undefined>) => {
    navigate(surface ? agentTabPath(tab, search, updates) : agentConsolePath(search, { tab, ...updates }))
  }

  if (legacyLink) return <LoadingState text={requestedTab === 'sessions' ? msg('正在打开会话管理') : msg('正在打开资源组')} />

  if ((selection || activeTab === 'groups') && clusterReady && !grainUnsupportedTab) {
    return (
      <section className="min-w-0 [overflow-wrap:anywhere]" data-testid="agent-console">
        {restricted ? <AgentGrainNotice /> : null}
        <ResourceGroupsView
          key={[scope.tenant, scope.project, scope.cluster, scope.namespace, allNamespaces, restricted].join('/')}
          ctx={ctx}
          api={api}
          scope={scope}
          search={search}
          selection={selection}
          showList={allowedTabs.includes('groups')}
          restricted={restricted}
        />
      </section>
    )
  }

  const descriptions: Record<AgentTab, string> = {
    groups: msg('用资源组限定 AI 可读取的对象范围。'),
    policies: msg('配置会话默认审批策略、决策时限和变更单最终审批人。'),
    sessions: restricted
      ? msg('选择资源组，管理只读会话和 AI 接入配置。')
      : manager
        ? msg('创建租户级、项目级或资源组级会话，配置权限并签发接入配置。')
        : msg('创建并接入自己的会话，配置默认审批、资源类型规则与具体资源例外。'),
    approvals: reviewerOnly
      ? msg('处理自己会话的申请，以及其他所有者转交的权限和修改申请。')
      : msg('核对 AI 请求的范围与操作。有权限时可以直接决定，缺少权限时由你选择是否向管理员申请。'),
  }

  return (
    <section className="min-w-0 [overflow-wrap:anywhere]" data-testid="agent-console">
      <PageHeader
        title={msg('智能体申请中心')}
        description={
          <>
            {descriptions[activeTab]}
            {clusterReady ? (
              <span className="mt-1 block">
                {msg('当前范围')}{' '}
                <Typography.Text className="inline-block max-w-full" code>
                  {scope.cluster}
                </Typography.Text>
                <span className="text-ink-weak"> / </span>
                {allNamespaces ? (
                  <>
                    <Typography.Text strong>{msg('全部空间')}</Typography.Text>
                  </>
                ) : scope.namespace ? (
                  <Typography.Text className="inline-block max-w-full" code>
                    {scope.namespace}
                  </Typography.Text>
                ) : (
                  msg('未选择空间。')
                )}
              </span>
            ) : restricted ? (
              ' ' + msg('资源组与只读会话需要先在页面顶部选择集群。')
            ) : manager ? (
              ' ' + msg('资源组需要先在页面顶部选择集群；审批与策略可直接查看。')
            ) : reviewerOnly ? (
              ' ' + msg('权限申请和修改申请可直接查看，无需先选择集群。')
            ) : (
              ' ' + msg('权限申请和修改申请可直接查看。管理资源组和会话审批策略需要先选择集群。')
            )}
          </>
        }
      />
      {restricted && !grainUnsupportedTab ? <AgentGrainNotice /> : null}
      {grainUnsupportedTab ? (
        <AgentGrainUnsupportedTabNotice
          tab={grainUnsupportedTab}
          onBackToGroups={() => navigate(agentTabPath('groups', search, { approval: null, request: null }))}
        />
      ) : (
        <>
          {!clusterReady && agentTabNeedsCluster(activeTab) ? (
            <Alert
              type="warning"
              showIcon
              title={msg('请先选择集群')}
              description={
                restricted
                  ? msg('资源组与只读会话需要先在页面顶部的范围选择器中选择集群；选择后可查看该空间或全部空间。')
                  : manager
                    ? msg('资源组需要先在页面顶部的范围选择器中选择集群；选择后可查看该空间或全部空间；审批与策略可直接查看。')
                    : msg('请先选择集群再查看资源组与会话审批策略。权限申请和修改申请可直接查看。')
              }
            />
          ) : null}
          {activeTab === 'sessions' && (!workspaceRequested || scopeReady) ? (
            <SessionsManagementView
              key={[rawParams.get('session'), rawParams.get('sessionUID')].join('/')}
              api={api}
              ctx={ctx}
              scope={{ ...scope, restricted }}
              search={search}
              onNavigate={navigate}
            />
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
          {!restricted && activeTab === 'policies' ? (
            <div className="grid min-w-0 grid-cols-1 gap-4">
              <ModificationPoliciesView api={api} identities={auth.identities} tenant={scope.tenant} project={scope.project} />
              <ChangeApprovalPolicyView api={api} identities={auth.identities} />
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
