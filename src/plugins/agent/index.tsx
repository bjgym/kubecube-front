import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { ShieldCheck } from 'lucide-react'
import { AgentConsole } from './AgentConsole'
import { agentApi } from '@/api/agent'
import { useScopeState } from '@/shell/scope-service'
import { NavItem } from '../shared'
import type { PageProps } from '@/shell/ui-service'
import { ResourceGroupDetailView } from './views/ResourceGroupDetailView'

export const AGENT_PATH = '/control/agent'

// The application centre acts on one workspace: a resource group lives in a
// namespace of a cluster, and the console must create and search them where the
// operator is working. The previous version hard-coded a demo namespace and
// cluster, which made every create fail on a real install; the scope service is
// the single source for those two values (see the shell's ScopeService).
function AgentStandalonePage() {
  const scope = useScopeState()
  if (!scope.cluster || !scope.namespace) {
    return (
      <Alert
        type="warning"
        showIcon
        title="请先选择集群与命名空间"
        description="智能体申请中心在所选工作空间内创建资源组与授权；请用页面顶部的范围选择器指定集群和命名空间。"
      />
    )
  }
  return (
    <AgentConsole
      api={agentApi}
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

/** The route wrapper: it owns the back navigation and the scope guard. */
function ResourceGroupDetailRoute({ ctx, namespace, name }: { ctx: Context; namespace: string; name: string }) {
  const scope = useScopeState()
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
  return <ResourceGroupDetailView api={agentApi} namespace={namespace} name={name} onBack={() => void ctx.router.navigate(AGENT_PATH)} />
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

    // The five surfaces used to be five routes. They are one page with tabs now,
    // and every old bookmark -- including a resource-group detail path that no
    // longer exists -- comes back to it instead of 404ing.
    for (const path of [
      '/control/agent/resource-groups',
      '/control/agent/sessions',
      '/control/agent/permissions',
      '/control/agent/change-requests',
      '/control/agent/requests',
    ])
      ctx.router.registerRedirect(path, AGENT_PATH)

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
      component: () => <AgentStandalonePage />,
    })
  },
}
