import { msg, useMessage } from '@/shell/i18n/messages'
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
  {
    view: 'environments',
    get label() {
      return msg('运行时实例')
    },
    icon: Boxes,
    order: 10,
  },
  {
    view: 'ai-environments',
    get label() {
      return msg('AI 工作环境')
    },
    icon: Sparkles,
    order: 15,
  },
  {
    view: 'templates',
    get label() {
      return msg('运行时模版')
    },
    icon: LayoutTemplate,
    order: 20,
  },
  {
    view: 'tool-source',
    get label() {
      return msg('开发工具源')
    },
    icon: Wrench,
    order: 25,
  },
  {
    view: 'middleware-templates',
    get label() {
      return msg('中间件模板')
    },
    icon: Package,
    order: 30,
  },
  {
    view: 'middleware-instances',
    get label() {
      return msg('中间件实例')
    },
    icon: Database,
    order: 40,
  },
  {
    view: 'gateways',
    get label() {
      return msg('网关与路由')
    },
    icon: Network,
    order: 50,
  },
  {
    view: 'llm',
    get label() {
      return msg('LLM配置')
    },
    icon: BrainCircuit,
    order: 55,
  },
  {
    view: 'credentials',
    get label() {
      return msg('MCP 与集成凭据')
    },
    icon: KeyRound,
    order: 60,
  },
  {
    view: 'runs',
    get label() {
      return msg('E2E 执行记录')
    },
    icon: ScrollText,
    order: 70,
  },
]

function isAgentEnvView(value: string | undefined): value is AgentEnvView {
  return agentEnvViews.some((item) => item.view === value)
}

/** A runtime selection can change the query without changing the route. */
function useRouterLocation(ctx: Context): { path: string; query: string } {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.list(),
  )
}

export function AgentEnvStandalonePage({ ctx, view }: { ctx: Context; view?: string }) {
  const msg = useMessage()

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
    return <Alert type="warning" showIcon title={msg('请先选择集群')} description={msg('智能体环境控制台需要明确的目标集群。')} />
  }
  if (!isAgentEnvView(view)) {
    return <Alert type="warning" showIcon title={msg('智能体环境页面不存在')} />
  }
  return (
    <AgentEnvConsole
      api={api}
      activeView={view}
      search={router.query}
      onNavigate={(nextView, envId) => {
        const query = new URLSearchParams(router.query)
        if (envId) query.set('envId', envId)
        else query.delete('envId')
        void ctx.router.navigate(`${AGENTENV_PATH}/${nextView}?${query.toString()}`)
      }}
      platformAdmin={Boolean(auth.identities.platformAdmin)}
      tenantAdmin={Boolean(auth.identities.tenantAdmin)}
      projectAdmin={Boolean(auth.identities.projectAdmin)}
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
      component: (navProps) => <NavGroup navProps={navProps} label={msg('智能体环境')} icon={Bot} />,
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
