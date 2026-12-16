import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { ShieldCheck } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { AgentConsole } from './AgentConsole'
import { agentApi } from '@/api/agent'
import { clusterIsRestricted } from '@/domain/cluster-grain'
import { useScopeState } from '@/shell/scope-service'
import { NavItem } from '../shared'
import type { PageProps } from '@/shell/ui-service'
import { ResourceGroupDetailView } from './views/ResourceGroupDetailView'
import { AGENT_PATH } from './paths'

export { AGENT_PATH } from './paths'

/** The router's current location, so URL query state re-renders its readers. */
function useRouterLocation(ctx: Context): { path: string; query: string } {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.list(),
  )
}

// The application centre acts on one workspace: a resource group lives in a
// namespace of a cluster, and the console must create and search them where the
// operator is working. The workspace is needed by the group, session and
// authorization views; the request queue and change requests read platform-wide
// objects, so a reviewer can open the centre without a workspace selected. Each
// view guards itself instead of the whole page refusing to render.
//
// A namespace-grain workspace is the one whole-page exception: the centre's
// objects and sessions cannot be stored or executed for a member whose only
// namespace is not part of platform tenancy. Showing forms there would end in a
// permission error the operator cannot fix, so the page names the limit first.
function AgentStandalonePage({ ctx }: { ctx: Context }) {
  const scope = useScopeState()
  const router = useRouterLocation(ctx)
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  if (clusterIsRestricted(currentCluster)) {
    return <AgentRestrictedWorkspace cluster={scope.cluster} namespace={scope.namespace} />
  }
  return (
    <AgentConsole
      api={agentApi}
      search={router.query}
      onNavigate={(path) => void ctx.router.navigate(path)}
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        clusters: scope.clusters.map((cluster) => ({
          value: cluster.clusterName,
          label: cluster.clusterDisplayName || cluster.clusterName,
        })),
        namespaces: scope.namespaces.map((namespace) => namespace.metadata.name),
      }}
    />
  )
}

function AgentRestrictedWorkspace({ cluster, namespace }: { cluster: string; namespace: string }) {
  return (
    <div data-test="agent-restricted-workspace">
      <Alert
        type="warning"
        showIcon
        title="智能体申请中心不支持受限工作空间"
        description={
          <div>
            <div>
              当前工作空间 {cluster}
              {namespace ? ` / ${namespace}` : ''}{' '}
              属于命名空间粒度成员（受限）。智能体申请中心需要在平台侧保存资源组、会话和授权，并依赖成员侧的智能体组件与用户身份代理；这些能力不在受限粒度的范围内。
            </div>
            <div className="mt-1">这不是账号缺少授权。该命名空间内的资源控制台、YAML 编排等命名空间级功能仍可正常使用。</div>
            <div className="mt-1">请切换到完整集群的工作空间后再使用智能体申请中心。</div>
          </div>
        }
      />
    </div>
  )
}

/** The route wrapper: it owns the back navigation and the detail page's actions. */
function ResourceGroupDetailRoute({ ctx, namespace, name }: { ctx: Context; namespace: string; name: string }) {
  const scope = useScopeState()
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  if (clusterIsRestricted(currentCluster)) {
    return <AgentRestrictedWorkspace cluster={scope.cluster} namespace={namespace} />
  }
  if (!scope.cluster || !namespace || !name) {
    return (
      <Alert
        type="warning"
        showIcon
        title="请先选择集群与命名空间"
        description="资源组在所选工作空间内；请用页面顶部的范围选择器指定集群和命名空间，或从资源组列表进入。"
      />
    )
  }
  return (
    <ResourceGroupDetailView
      api={agentApi}
      namespace={namespace}
      name={name}
      onBack={() => void ctx.router.navigate(`${AGENT_PATH}${ctx.router.search}`)}
    />
  )
}

export const agentPlugin: Plugin.Object<void> = {
  name: 'kubecube-agent',
  inject: ['ui', 'router', 'policy', 'scope'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-agent',
      order: 91,
      area: 'control',
      label: '智能体申请中心',
      path: AGENT_PATH,
      component: (navProps) => <NavItem navProps={navProps} path={AGENT_PATH} label="智能体申请中心" icon={ShieldCheck} />,
    })

    // The five surfaces used to be five routes; the console now has three tabs
    // and a group page, so every old bookmark lands on the surface that owns its
    // content: sessions belong to a group, and the two request queues are
    // switches inside 审批.
    const legacyRoutes: Array<[string, string]> = [
      ['/control/agent/resource-groups', `${AGENT_PATH}?tab=groups`],
      ['/control/agent/sessions', `${AGENT_PATH}?tab=groups`],
      ['/control/agent/permissions', `${AGENT_PATH}?tab=permissions`],
      ['/control/agent/change-requests', `${AGENT_PATH}?tab=approvals&approval=change`],
      ['/control/agent/requests', `${AGENT_PATH}?tab=approvals&approval=permission`],
    ]
    for (const [path, target] of legacyRoutes) ctx.router.registerRedirect(path, target)

    // The group detail path is a page again: a group is an object with its own
    // environment, UID, default mode and TTL, not a row that opens a tab.
    ctx.ui.place('page', {
      id: 'agent-group-page',
      order: 92,
      path: '/control/agent/resource-groups/:namespace/:name',
      area: 'control',
      label: '资源组详情',
      showScope: false,
      policy: { feature: 'mcp', roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin', 'reviewer'] },
      component: (props: PageProps) => (
        <ResourceGroupDetailRoute ctx={ctx} namespace={props.params.namespace || ''} name={props.params.name || ''} />
      ),
    })

    ctx.ui.place('page', {
      id: 'agent-page',
      order: 91,
      path: AGENT_PATH,
      area: 'control',
      label: '智能体申请中心',
      showScope: true,
      policy: { feature: 'mcp', roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin', 'reviewer'] },
      component: () => <AgentStandalonePage ctx={ctx} />,
    })
  },
}
