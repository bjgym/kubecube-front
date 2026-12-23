import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { Boxes, ClipboardCheck, KeyRound, Shield, ShieldCheck } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { AgentConsole } from './AgentConsole'
import { agentApi } from '@/api/agent'
import { clusterIsRestricted } from '@/domain/cluster-grain'
import { clusterTargetOption } from '@/domain/cluster-target'
import { agentTabsFor, type AgentTab } from '@/domain/agent-navigation'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { NavGroup, NavItem } from '../shared'
import type { NavMenuProps, PageProps } from '@/shell/ui-service'
import { ResourceGroupDetailView } from './views/ResourceGroupDetailView'
import { AGENT_APPROVALS_PATH, AGENT_GROUPS_PATH, AGENT_PATH, AGENT_POLICIES_PATH, AGENT_SESSIONS_PATH } from './paths'

export { AGENT_APPROVALS_PATH, AGENT_GROUPS_PATH, AGENT_PATH, AGENT_POLICIES_PATH, AGENT_SESSIONS_PATH } from './paths'

const AGENT_SURFACES: Array<{
  tab: AgentTab
  path: string
  label: string
  icon: typeof Boxes
  policy: { feature: 'mcp'; requiresManager?: boolean }
}> = [
  { tab: 'sessions', path: AGENT_SESSIONS_PATH, label: '会话管理', icon: KeyRound, policy: { feature: 'mcp' } },
  { tab: 'groups', path: AGENT_GROUPS_PATH, label: '资源组', icon: Boxes, policy: { feature: 'mcp' } },
  { tab: 'approvals', path: AGENT_APPROVALS_PATH, label: '审批', icon: ClipboardCheck, policy: { feature: 'mcp' } },
  { tab: 'policies', path: AGENT_POLICIES_PATH, label: '策略', icon: Shield, policy: { feature: 'mcp', requiresManager: true } },
]

/** The router's current location, so URL query state re-renders its readers. */
function useRouterLocation(ctx: Context): { path: string; query: string } {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.list(),
  )
}

// The application centre acts on the selected cluster and namespace. A
// resource group lives in a namespace, but 全部空间 lists every namespace of the
// cluster instead of requiring one; only creation waits for a single namespace.
// The request queue and change requests read platform-wide objects, so a
// reviewer can open the centre without a workspace selected. Each view guards
// itself instead of the whole page refusing to render.
//
// A namespace-grain workspace opens the centre for resource groups, declared
// members and readonly sessions. The views receive the grain flag from the
// current cluster so they can hide the surfaces grain does not have (manual
// authorizations, permission requests and change approvals) and state the
// limit themselves; the page itself is no longer refused.
function AgentStandalonePage({ ctx, surface }: { ctx: Context; surface?: AgentTab }) {
  const scope = useScopeState()
  const router = useRouterLocation(ctx)
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  return (
    <AgentConsole
      api={agentApi}
      search={router.query}
      surface={surface}
      restricted={clusterIsRestricted(currentCluster)}
      scopeReady={scope.initialized || Boolean(scope.error)}
      onNavigate={(path) => void ctx.router.navigate(path)}
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        tenant: scope.tenant,
        project: scope.project,
        allNamespaces: scope.allNamespaces,
        clusters: scope.clusters.map((cluster) => clusterTargetOption(cluster, cluster.clusterDisplayName || cluster.clusterName)),
        namespaces: scope.namespaces.map((namespace) => namespace.metadata.name),
        tenants: scope.tenants
          .map((tenant) => ({ name: tenant.metadata.name, uid: tenant.metadata.uid }))
          .filter((tenant) => Boolean(tenant.name)),
        projects: scope.projects
          .map((project) => ({ name: project.metadata.name, uid: project.metadata.uid }))
          .filter((project) => Boolean(project.name)),
        restricted: clusterIsRestricted(currentCluster),
      }}
    />
  )
}

/**
 * One sidebar entry per primary surface. The shell filters paths through the
 * page policy; identity and workspace-grain rules decide which surfaces the
 * current operator can actually open.
 */
function AgentNavItem({ navProps, tab }: { navProps: NavMenuProps; tab: AgentTab }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  const surface = AGENT_SURFACES.find((item) => item.tab === tab)
  if (!surface || !agentTabsFor(auth.identities, { restricted: clusterIsRestricted(currentCluster) }).includes(tab)) return null
  return <NavItem navProps={navProps} path={surface.path} label={surface.label} icon={surface.icon} />
}

/** The route wrapper: it owns the back navigation and the detail page's actions. */
function ResourceGroupDetailRoute({ ctx, namespace, name }: { ctx: Context; namespace: string; name: string }) {
  const scope = useScopeState()
  const currentCluster = scope.clusters.find((cluster) => cluster.clusterName === scope.cluster)
  if (!scope.cluster || !namespace || !name) {
    return (
      <Alert
        type="warning"
        showIcon
        title="请先选择集群"
        description="资源组在所选集群的空间内；请用页面顶部的范围选择器选择集群，或从资源组列表进入。"
      />
    )
  }
  return (
    <ResourceGroupDetailView
      api={agentApi}
      namespace={namespace}
      name={name}
      cluster={scope.cluster}
      scopeNamespaces={scope.namespaces.map((namespace) => namespace.metadata.name)}
      restricted={clusterIsRestricted(currentCluster)}
      ctx={ctx}
      onBack={() => void ctx.router.navigate(`${AGENT_GROUPS_PATH}${ctx.router.search}`)}
    />
  )
}

export const agentPlugin: Plugin.Object<void> = {
  name: 'kubecube-agent',
  inject: ['ui', 'router', 'policy', 'scope', 'theme'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-agent',
      order: 91,
      area: 'workspace',
      label: '智能体申请中心',
      component: (navProps) => <NavGroup navProps={navProps} label="智能体申请中心" icon={ShieldCheck} />,
    })

    AGENT_SURFACES.forEach((surface, index) => {
      ctx.ui.place('nav.menu', {
        id: `ctrl-agent-${surface.tab}`,
        order: (index + 1) * 10,
        area: 'workspace',
        parentId: 'ctrl-agent',
        label: surface.label,
        path: surface.path,
        component: (navProps) => <AgentNavItem navProps={navProps} tab={surface.tab} />,
      })
      ctx.ui.place('page', {
        id: `agent-${surface.tab}-page`,
        order: 93 + index,
        path: surface.path,
        area: 'workspace',
        label: '智能体申请中心',
        showScope: true,
        policy: surface.policy,
        component: () => <AgentStandalonePage ctx={ctx} surface={surface.tab} />,
      })
    })

    // The five surfaces used to be five routes; the console now has three
    // sidebar surfaces and a group page, so every old bookmark lands on the
    // surface that owns its content: sessions and authorizations belong to a
    // group/session, and the two request queues are the switches inside 审批.
    const legacyRoutes: Array<[string, string]> = [
      ['/control/agent/permissions', AGENT_GROUPS_PATH],
      ['/control/agent/change-requests', `${AGENT_APPROVALS_PATH}?approval=change`],
      ['/control/agent/requests', `${AGENT_APPROVALS_PATH}?approval=permission`],
    ]
    for (const [path, target] of legacyRoutes) ctx.router.registerRedirect(path, target)

    // The group detail path is a page again: a group is an object with its own
    // environment, UID, default mode and TTL, not a row that opens a tab.
    // Like the centre itself it is reachable by any signed-in account with the
    // feature on: an ordinary session owner opens a group page to configure a
    // per-session policy, while the server and the RBAC-gated views still decide
    // what each identity may read and act on.
    ctx.ui.place('page', {
      id: 'agent-group-page',
      order: 92,
      path: '/control/agent/resource-groups/:namespace/:name',
      area: 'workspace',
      label: '资源组详情',
      showScope: false,
      policy: { feature: 'mcp' },
      component: (props: PageProps) => (
        <ResourceGroupDetailRoute ctx={ctx} namespace={props.params.namespace || ''} name={props.params.name || ''} />
      ),
    })

    ctx.ui.place('page', {
      id: 'agent-page',
      order: 91,
      path: AGENT_PATH,
      area: 'workspace',
      label: '智能体申请中心',
      showScope: true,
      // Session owners reach their own modification queue here, so the page is
      // authenticated-only; server-derived views decide what each row allows.
      policy: { feature: 'mcp' },
      component: () => <AgentStandalonePage ctx={ctx} />,
    })
  },
}
