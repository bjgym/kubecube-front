import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { Bot, Boxes, BrainCircuit, Database, KeyRound, LayoutTemplate, Network, Package, ScrollText, Sparkles, Wrench } from 'lucide-react'
import { useMemo, useSyncExternalStore } from 'react'
import { AgentEnvConsole, type AgentEnvView } from './AgentEnvConsole'
import { AgentEnvApi } from './domain/api'
import { clusterIsRestricted } from '@/domain/cluster-grain'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { NavGroup, NavItem } from '../shared'

export const AGENTENV_PATH = '/control/agentenv'

const agentEnvViews: Array<{
  view: AgentEnvView
  label: string
  icon: typeof Boxes
  order: number
}> = [
  { view: 'environments', label: '运行时实例', icon: Boxes, order: 10 },
  { view: 'ai-environments', label: 'AI 工作环境', icon: Sparkles, order: 15 },
  { view: 'templates', label: '运行时模版', icon: LayoutTemplate, order: 20 },
  { view: 'tool-source', label: '开发工具源', icon: Wrench, order: 25 },
  { view: 'middleware-templates', label: '中间件模板', icon: Package, order: 30 },
  { view: 'middleware-instances', label: '中间件实例', icon: Database, order: 40 },
  { view: 'gateways', label: '网关与路由', icon: Network, order: 50 },
  { view: 'llm', label: 'LLM配置', icon: BrainCircuit, order: 55 },
  { view: 'credentials', label: 'MCP 与集成凭据', icon: KeyRound, order: 60 },
  { view: 'runs', label: 'E2E 执行记录', icon: ScrollText, order: 70 },
]

function isAgentEnvView(value: string | undefined): value is AgentEnvView {
  return agentEnvViews.some((item) => item.view === value)
}

/**
 * The router's current location.
 *
 * A deep link from a resource group's page changes only the page query, not the
 * route, so the view has to subscribe to be re-rendered with the new group.
 */
function useRouterLocation(ctx: Context): { path: string; query: string } {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.list(),
  )
}

export function AgentEnvStandalonePage({ ctx, view }: { ctx: Context; view?: string }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const router = useRouterLocation(ctx)
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  const api = useMemo(
    () =>
      new AgentEnvApi('/api/v1/agentenv', {
        onUnauthorized: () => ctx.auth.handleUnauthorized(),
      }),
    [ctx],
  )
  if (!scope.cluster && view !== 'tool-source') {
    return <Alert type="warning" showIcon title="请先选择集群" description="智能体环境控制台需要明确的目标集群。" />
  }
  if (!isAgentEnvView(view)) {
    return <Alert type="warning" showIcon title="智能体环境页面不存在" />
  }
  return (
    <AgentEnvConsole
      api={api}
      activeView={view}
      search={router.query}
      onOpenGroup={(link) => {
        // Back to the group's own page, keeping the workspace scope it was
        // opened in; only the group's location is written into the path.
        const query = new URLSearchParams(router.query.replace(/^\?/, ''))
        for (const key of ['groupCluster', 'groupNamespace', 'groupName']) query.delete(key)
        const kept = query.toString()
        void ctx.router.navigate(
          `/control/agent/resource-groups/${encodeURIComponent(link.namespace)}/${encodeURIComponent(link.name)}${kept ? `?${kept}` : ''}`,
        )
      }}
      onNavigate={(nextView, envId) => {
        const query = new URLSearchParams(router.query)
        if (envId) query.set('envId', envId)
        else query.delete('envId')
        void ctx.router.navigate(`${AGENTENV_PATH}/${nextView}?${query.toString()}`)
      }}
      platformAdmin={Boolean(auth.identities.platformAdmin)}
      tenantAdmin={Boolean(auth.identities.tenantAdmin)}
      restricted={clusterIsRestricted(currentCluster)}
      currentUser={auth.user?.AccountId || ''}
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        tenant: scope.tenant,
        tenantOptions: scope.tenants.map(({ metadata, spec }) => {
          const value = metadata.name
          const displayName = String(spec?.displayName || value)
          return { value, label: displayName === value ? value : `${displayName} (${value})` }
        }),
        project: scope.project,
        allNamespaces: scope.allNamespaces,
        namespaces: scope.namespaces.map((namespace) => namespace.metadata.name),
        tenants: scope.tenants.map((tenant) => ({ name: tenant.metadata.name, uid: tenant.metadata.uid })),
        projects: scope.projects.map((project) => ({ name: project.metadata.name, uid: project.metadata.uid })),
      }}
    />
  )
}

export const agentenvPlugin: Plugin.Object<void> = {
  name: 'kubecube-agentenv',
  inject: ['ui', 'auth', 'scope', 'router', 'policy'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-agentenv',
      order: 25,
      area: 'workspace',
      component: (navProps) => <NavGroup navProps={navProps} label="智能体环境" icon={Bot} />,
    })

    for (const item of agentEnvViews) {
      const path = `${AGENTENV_PATH}/${item.view}`
      ctx.ui.place('nav.menu', {
        id: `ctrl-agentenv-${item.view}`,
        order: item.order,
        area: 'workspace',
        parentId: 'ctrl-agentenv',
        label: item.label,
        path,
        component: (navProps) => <NavItem navProps={navProps} path={path} label={item.label} icon={item.icon} />,
      })
    }

    ctx.ui.place('page', {
      id: 'agentenv-tool-source-page',
      order: 91,
      path: `${AGENTENV_PATH}/tool-source`,
      area: 'workspace',
      label: '开发工具源',
      showScope: false,
      policy: { feature: 'agentenv' },
      component: () => <AgentEnvStandalonePage ctx={ctx} view="tool-source" />,
    })
    ctx.ui.place('page', {
      id: 'agentenv-page',
      order: 92,
      path: `${AGENTENV_PATH}/:view`,
      area: 'workspace',
      label: '智能体环境',
      showScope: true,
      policy: { feature: 'agentenv' },
      component: (props) => <AgentEnvStandalonePage ctx={ctx} view={props.params.view} />,
    })
    ctx.router.registerRedirect(AGENTENV_PATH, `${AGENTENV_PATH}/environments`)
  },
}
