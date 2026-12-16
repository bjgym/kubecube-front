import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Segmented, Select, Typography } from 'antd'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { LoadingState } from '@/shell/components/feedback.tsx'
import { useAuthState } from '@/shell/auth-service'
import type { ResourceGroup } from '@/types/agent'
import {
  AGENT_TAB_OPTIONS,
  agentGroupFromSearch,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsWorkspace,
  type AgentTab,
} from '@/domain/agent-navigation'
import { agentConsolePath, agentGroupDetailPath } from './paths'
import { ChangeRequestsView } from './views/ChangeRequestsView'
import { PermissionsView } from './views/PermissionsView'
import { RequestsView } from './views/RequestsView'
import { ResourceGroupsView } from './views/ResourceGroupsView'
import { SessionsView } from './views/SessionsView'

export type { AgentTab } from '@/domain/agent-navigation'

/** The workspace the centre acts on: the selected cluster and namespace, plus
 * the lists the create dialogs offer. They come from ScopeService so an operator
 * creates groups where they are actually working. */
export interface AgentScope {
  cluster: string
  namespace: string
  clusters: Array<{ value: string; label: string }>
  namespaces: string[]
}

/** MCP 申请中心：资源组 → 会话 → 授权 → 变更单 → 请求中心的五个人工面。 */
export function AgentConsole({
  api,
  scope,
  search = '',
  onNavigate,
}: {
  api: AgentApi
  scope: AgentScope
  /** The current query string; the active tab and selected group are URL state. */
  search?: string
  onNavigate?: (path: string) => void
}) {
  const auth = useAuthState()
  const tabs = AGENT_TAB_OPTIONS.filter((option) => agentTabsFor(auth.identities).includes(option.value))
  const activeTab = agentTabFromSearch(search, auth.identities)
  const groupName = activeTab === 'sessions' ? agentGroupFromSearch(search) : ''
  const workspaceReady = Boolean(scope.cluster && scope.namespace)
  const navigate =
    onNavigate ??
    ((path: string) => {
      // A console rendered without a router (a component test, for instance) can
      // still change tabs through the browser's History API.
      window.history.pushState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.namespace],
    queryFn: () => api.listResourceGroups(scope.namespace),
    // A reviewer's request queue does not need the group list (the role cannot
    // read one), and a tab that needs the list only asks once there is a
    // workspace and -- for 会话 -- a group to resolve.
    enabled: workspaceReady && (activeTab === 'groups' || (activeTab === 'sessions' && Boolean(groupName))),
  })
  const activeGroup = groupName ? groups.data?.items.find((group) => group.metadata.name === groupName) : undefined

  const openGroup = (group: ResourceGroup) => navigate(agentConsolePath(search, { tab: 'sessions', group: group.metadata.name }))
  const openDetail = (group: ResourceGroup) =>
    navigate(agentGroupDetailPath(group.metadata.namespace || scope.namespace, group.metadata.name, search))

  return (
    <section data-testid="agent-console">
      <PageHeader
        title="智能体申请中心"
        description={
          <>
            AI 会话的平台面：声明资源组、审查会话与授权、审批沙箱产出的变更单。
            {workspaceReady ? (
              <>
                {' '}
                当前工作空间 <Typography.Text code>{scope.cluster}</Typography.Text>
                <span className="text-ink-weak"> / </span>
                <Typography.Text code>{scope.namespace}</Typography.Text>。
              </>
            ) : (
              ' 资源组、会话与授权需要先在页面顶部选择集群与命名空间。'
            )}
          </>
        }
      />
      <div className="hidden sm:block" data-testid="agent-tabs-desktop">
        <Segmented
          block
          value={activeTab}
          options={tabs}
          onChange={(value) => navigate(agentConsolePath(search, { tab: value as AgentTab }))}
          className="mb-4"
        />
      </div>
      <div className="sm:hidden" data-testid="agent-tabs-mobile">
        <Select
          aria-label="智能体申请中心页签"
          className="mb-4 w-full"
          value={activeTab}
          options={tabs}
          onChange={(value) => navigate(agentConsolePath(search, { tab: value as AgentTab }))}
        />
      </div>
      {!workspaceReady && agentTabNeedsWorkspace(activeTab) ? (
        <Alert
          type="warning"
          showIcon
          title="请先选择集群与命名空间"
          description="资源组、会话与授权在当前工作空间内创建和读取；请用页面顶部的范围选择器指定集群和命名空间。"
        />
      ) : null}
      {workspaceReady && activeTab === 'groups' ? (
        <ResourceGroupsView api={api} scope={scope} onOpenGroup={openGroup} onOpenDetail={openDetail} />
      ) : null}
      {workspaceReady && activeTab === 'sessions' ? (
        groupName && groups.isLoading ? (
          <LoadingState text="正在读取资源组" />
        ) : groupName && groups.isError ? (
          <Alert
            type="error"
            showIcon
            title="资源组加载失败"
            description="无法确认这个资源组是否存在，请保留当前地址并重试。"
            action={
              <Button size="small" onClick={() => void groups.refetch()}>
                重试
              </Button>
            }
          />
        ) : activeGroup ? (
          <SessionsView api={api} group={activeGroup} />
        ) : (
          <Alert
            type="info"
            showIcon
            title={groupName ? `未找到资源组 ${groupName}` : '请先选择资源组'}
            description={
              groupName
                ? '当前工作空间中没有这个资源组，可能已被删除或需要切换工作空间。'
                : '会话挂在资源组下；在「资源组」页签点击一个资源组打开它的会话列表。'
            }
            action={
              <Button size="small" onClick={() => navigate(agentConsolePath(search, { tab: 'groups', group: null }))}>
                前往资源组
              </Button>
            }
          />
        )
      ) : null}
      {workspaceReady && activeTab === 'permissions' ? <PermissionsView api={api} scope={scope} /> : null}
      {activeTab === 'changes' ? <ChangeRequestsView api={api} /> : null}
      {activeTab === 'requests' ? <RequestsView api={api} /> : null}
    </section>
  )
}
