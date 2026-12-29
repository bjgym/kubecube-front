import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Button, Spin } from 'antd'
import { Boxes, FolderKanban, Package, Workflow, Rocket } from 'lucide-react'
import { useMemo } from 'react'
import { AgentEnvApi } from '../agentenv/domain/api'
import { AgentEnvContextStore } from '../agentenv/domain/context'
import { AppEnvironmentsView } from '../agentenv/views/AppEnvironmentsView'
import { ApplicationsView } from '../agentenv/views/ApplicationsView'
import { ProjectsView } from '../agentenv/views/ProjectsView'
import { ReleaseCenter } from '../agentenv/views/ReleaseCenter'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { NavGroup, NavItem } from '../shared'

export const BASELINE_PATH = '/control/baseline'
export const BASELINE_PROJECTS_PATH = `${BASELINE_PATH}/projects`
export const BASELINE_APPLICATIONS_PATH = `${BASELINE_PATH}/applications`
export const BASELINE_ENVIRONMENTS_PATH = `${BASELINE_PATH}/environments`
export const BASELINE_RELEASES_PATH = `${BASELINE_PATH}/releases`

type BaselineView = 'projects' | 'applications' | 'environments' | 'releases'

const baselineViews: Array<{
  view: BaselineView
  label: string
  icon: typeof Boxes
  path: string
  order: number
}> = [
  {
    view: 'projects',
    get label() {
      return msg('项目库')
    },
    icon: Package,
    path: BASELINE_PROJECTS_PATH,
    order: 10,
  },
  {
    view: 'applications',
    get label() {
      return msg('应用编排')
    },
    icon: Workflow,
    path: BASELINE_APPLICATIONS_PATH,
    order: 20,
  },
  {
    view: 'environments',
    get label() {
      return msg('预览环境')
    },
    icon: Boxes,
    path: BASELINE_ENVIRONMENTS_PATH,
    order: 30,
  },
  {
    view: 'releases',
    get label() {
      return msg('版本与发布')
    },
    icon: Rocket,
    path: BASELINE_RELEASES_PATH,
    order: 40,
  },
]

function BaselineStandalonePage({ ctx, view }: { ctx: Context; view: BaselineView }) {
  const msg = useMessage()
  const auth = useAuthState()
  const scope = useScopeState()
  const api = useMemo(
    () =>
      new AgentEnvApi('/api/v1/agentenv', {
        onUnauthorized: () => ctx.auth.handleUnauthorized(),
      }),
    [ctx],
  )
  if (scope.error)
    return (
      <Alert
        type="error"
        showIcon
        title={msg('工作空间加载失败')}
        description={scope.error}
        action={<Button onClick={() => void ctx.scope.refresh()}>{msg('重试')}</Button>}
      />
    )
  if (scope.loading || !scope.initialized || !auth.user) return <Spin />
  const context = {
    api,
    scope: {
      cluster: scope.cluster,
      registrationUID: scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)?.registrationUID,
      namespace: scope.namespace,
      namespaces: scope.namespaces.map((ns) => ns.metadata.name),
      tenant: scope.tenant,
      project: scope.project,
    },
    platformAdmin: Boolean(auth.identities.platformAdmin),
    currentUser: auth.user?.AccountId || '',
  }
  return (
    <AgentEnvContextStore.Provider value={context}>
      <section
        key={JSON.stringify([context.currentUser, scope.tenant, scope.project, scope.cluster, scope.namespace])}
        className="grid min-w-0 gap-4"
        data-testid="baseline-console"
      >
        {view === 'projects' ? <ProjectsView context={context} /> : null}
        {view === 'applications' ? <ApplicationsView context={context} /> : null}
        {view === 'environments' ? <AppEnvironmentsView context={context} /> : null}
        {view === 'releases' ? <ReleaseCenter context={context} ctx={ctx} /> : null}
      </section>
    </AgentEnvContextStore.Provider>
  )
}

export const baselinePlugin: Plugin.Object<void> = {
  name: 'kubecube-baseline',
  inject: ['ui', 'auth', 'scope', 'router', 'policy'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-baseline',
      order: 24,
      area: 'workspace',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('应用交付')} icon={FolderKanban} />,
    })

    for (const item of baselineViews) {
      ctx.ui.place('nav.menu', {
        id: `ctrl-baseline-${item.view}`,
        order: item.order,
        area: 'workspace',
        parentId: 'ctrl-baseline',
        label: item.label,
        path: item.path,
        component: (navProps) => <NavItem navProps={navProps} path={item.path} label={item.label} icon={item.icon} />,
      })
      ctx.ui.place('page', {
        id: `baseline-${item.view}-page`,
        order: 90 + item.order / 10,
        path: item.path,
        area: 'workspace',
        label: item.label,
        showScope: true,
        policy: { feature: 'agentenv' },
        component: () => <BaselineStandalonePage ctx={ctx} view={item.view} />,
      })
    }

    ctx.router.registerRedirect(BASELINE_PATH, BASELINE_PROJECTS_PATH)
  },
}
