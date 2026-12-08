import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { Bot, Boxes, Database, FolderKanban, KeyRound, LayoutTemplate, Network, Package, ScrollText, Workflow } from 'lucide-react'
import { useMemo } from 'react'
import { AgentEnvConsole, type AgentEnvView } from './AgentEnvConsole'
import { AgentEnvApi } from './domain/api'
import { AgentEnvContextStore } from './domain/context'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { NavGroup, NavItem } from '../shared'
import { AppEnvironmentsView } from './views/AppEnvironmentsView'
import { ApplicationsView } from './views/ApplicationsView'
import { ProjectsView } from './views/ProjectsView'

export const AGENTENV_PATH = '/control/agentenv'
export const BASELINE_PATH = '/control/baseline'
export const BASELINE_PROJECTS_PATH = `${BASELINE_PATH}/projects`
export const BASELINE_APPLICATIONS_PATH = `${BASELINE_PATH}/applications`
export const BASELINE_ENVIRONMENTS_PATH = `${BASELINE_PATH}/environments`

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

type BaselineView = 'projects' | 'applications' | 'environments'

const baselineViews: Array<{
  view: BaselineView
  label: string
  icon: typeof Boxes
  path: string
  order: number
}> = [
  { view: 'projects', label: '项目库', icon: Package, path: BASELINE_PROJECTS_PATH, order: 10 },
  { view: 'applications', label: '应用编排', icon: Workflow, path: BASELINE_APPLICATIONS_PATH, order: 20 },
  { view: 'environments', label: '应用环境', icon: Boxes, path: BASELINE_ENVIRONMENTS_PATH, order: 30 },
]

function BaselineStandalonePage({ ctx, view }: { ctx: Context; view: BaselineView }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const api = useMemo(
    () =>
      new AgentEnvApi('/api/v1/agentenv', {
        onUnauthorized: () => ctx.auth.handleUnauthorized(),
      }),
    [ctx],
  )
  const context = {
    api,
    scope: {
      cluster: scope.cluster,
      namespace: scope.namespace,
      tenant: scope.tenant,
      project: scope.project,
    },
    platformAdmin: Boolean(auth.identities.platformAdmin),
  }
  return (
    <AgentEnvContextStore.Provider value={context}>
      <section className="agentenv-console" data-testid="baseline-console">
        {view === 'projects' ? <ProjectsView context={context} /> : null}
        {view === 'applications' ? <ApplicationsView context={context} /> : null}
        {view === 'environments' ? <AppEnvironmentsView context={context} /> : null}
      </section>
    </AgentEnvContextStore.Provider>
  )
}

export function AgentEnvStandalonePage({ ctx, view }: { ctx: Context; view?: string }) {
  const auth = useAuthState()
  const scope = useScopeState()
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
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        tenant: scope.tenant,
        project: scope.project,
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
      area: 'control',
      component: (navProps) => <NavGroup navProps={navProps} label="智能体环境" icon={Bot} />,
    })

    for (const item of agentEnvViews) {
      const path = `${AGENTENV_PATH}/${item.view}`
      ctx.ui.place('nav.menu', {
        id: `ctrl-agentenv-${item.view}`,
        order: item.order,
        area: 'control',
        parentId: 'ctrl-agentenv',
        label: item.label,
        path,
        component: (navProps) => <NavItem navProps={navProps} path={path} label={item.label} icon={item.icon} />,
      })
    }

    ctx.ui.place('nav.menu', {
      id: 'ctrl-baseline',
      order: 24,
      area: 'control',
      component: (navProps) => <NavGroup navProps={navProps} label="基准环境" icon={FolderKanban} />,
    })

    for (const item of baselineViews) {
      ctx.ui.place('nav.menu', {
        id: `ctrl-baseline-${item.view}`,
        order: item.order,
        area: 'control',
        parentId: 'ctrl-baseline',
        label: item.label,
        path: item.path,
        component: (navProps) => <NavItem navProps={navProps} path={item.path} label={item.label} icon={item.icon} />,
      })
      ctx.ui.place('page', {
        id: `baseline-${item.view}-page`,
        order: 90 + item.order / 10,
        path: item.path,
        area: 'control',
        label: item.label,
        showScope: true,
        policy: { feature: 'agentenv' },
        component: () => <BaselineStandalonePage ctx={ctx} view={item.view} />,
      })
    }

    ctx.ui.place('page', {
      id: 'agentenv-page',
      order: 92,
      path: `${AGENTENV_PATH}/:view`,
      area: 'control',
      label: '智能体环境',
      showScope: true,
      policy: { feature: 'agentenv' },
      component: (props) => <AgentEnvStandalonePage ctx={ctx} view={props.params.view} />,
    })
    ctx.router.registerRedirect(AGENTENV_PATH, `${AGENTENV_PATH}/environments`)
    ctx.router.registerRedirect(BASELINE_PATH, BASELINE_PROJECTS_PATH)
  },
}
