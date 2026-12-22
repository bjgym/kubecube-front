import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { Bot, Boxes, Database, KeyRound, LayoutTemplate, Network, Package, ScrollText } from 'lucide-react'
import { useMemo } from 'react'
import { AgentEnvConsole, type AgentEnvView } from './AgentEnvConsole'
import { AssistantLauncher } from './AssistantPanel'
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
  { view: 'templates', label: '运行时模版', icon: LayoutTemplate, order: 20 },
  { view: 'middleware-templates', label: '中间件模板', icon: Package, order: 30 },
  { view: 'middleware-instances', label: '中间件实例', icon: Database, order: 40 },
  { view: 'gateways', label: '网关与路由', icon: Network, order: 50 },
  { view: 'credentials', label: 'MCP 与模型凭据', icon: KeyRound, order: 60 },
  { view: 'runs', label: 'E2E 执行记录', icon: ScrollText, order: 70 },
]

function isAgentEnvView(value: string | undefined): value is AgentEnvView {
  return agentEnvViews.some((item) => item.view === value)
}

export function AgentEnvStandalonePage({ ctx, view }: { ctx: Context; view?: string }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  const api = useMemo(
    () =>
      new AgentEnvApi('/api/v1/agentenv', {
        onUnauthorized: () => ctx.auth.handleUnauthorized(),
      }),
    [ctx],
  )
  if (!scope.cluster) {
    return <Alert type="warning" showIcon title="请先选择集群" description="智能体环境控制台需要明确的目标集群。" />
  }
  if (!isAgentEnvView(view)) {
    return <Alert type="warning" showIcon title="智能体环境页面不存在" />
  }
  return (
    <AgentEnvConsole
      api={api}
      activeView={view}
      onNavigate={(nextView) => void ctx.router.navigate(`${AGENTENV_PATH}/${nextView}`)}
      platformAdmin={Boolean(auth.identities.platformAdmin)}
      restricted={clusterIsRestricted(currentCluster)}
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        tenant: scope.tenant,
        project: scope.project,
        allNamespaces: scope.allNamespaces,
        namespaces: scope.namespaces.map((namespace) => namespace.metadata.name),
      }}
    />
  )
}

export const agentenvPlugin: Plugin.Object<void> = {
  name: 'kubecube-agentenv',
  inject: ['ui', 'auth', 'scope', 'router', 'policy', 'assistantContext'],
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

    // Global KubeCube Assistant entry: a per-user console drawer, independent of
    // the assistant's own runtime lifecycle and available on every workspace page.
    ctx.ui.place('floating', {
      id: 'kubecube-assistant',
      order: 20,
      component: () => <AssistantLauncher ctx={ctx} />,
    })

    // Structured page context contributed by the workspace shell: the four-level
    // scope and, on resource-group detail routes, the logical group reference.
    ctx.effect(() =>
      ctx.assistantContext.register('kubecube-workspace', () => {
        const scope = ctx.scope.list()
        const resolved = ctx.router.resolve(ctx.router.path)
        const params = resolved?.params ?? {}
        const page: Record<string, unknown> = {
          workspace: {
            cluster: scope.cluster,
            namespace: scope.namespace,
            tenant: scope.tenant,
            project: scope.project,
            all_namespaces: scope.allNamespaces,
          },
        }
        if (ctx.router.path.startsWith('/control/agent/resource-groups/') && params.namespace && params.name) {
          page.resource_group = {
            apiVersion: 'app.kubecube.io/v1',
            kind: 'ResourceGroup',
            cluster: scope.cluster,
            namespace: params.namespace,
            name: params.name,
          }
        }
        return page
      }),
    )
  },
}
