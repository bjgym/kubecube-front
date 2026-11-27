import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import AppLayout from '@/layouts/AppLayout.vue'
import { useAuthStore } from '@/stores/auth'
import { useFeatureStore } from '@/stores/feature'
import { createUnauthorizedGate } from '@/utils/unauthorized'
import { useScopeStore } from '@/stores/scope'
import { canAccessPath } from '@/config/policy'
import { getResourceConfig } from '@/config/resources'
import { splitInternalLocation } from '@/utils/last-location'

const routes: RouteRecordRaw[] = [
  { path: '/login', name: 'login', component: () => import('@/views/auth/LoginView.vue'), meta: { public: true, title: '登录' } },
  {
    path: '/noauth',
    name: 'noauth',
    component: () => import('@/views/error/ForbiddenView.vue'),
    meta: { public: true, title: '无访问权限' },
  },
  {
    path: '/',
    component: AppLayout,
    redirect: '/namespace',
    children: [
      { path: 'namespace', name: 'namespace', component: () => import('@/views/namespace/NamespaceView.vue'), meta: { title: '空间总览' } },
      {
        path: 'metauser',
        redirect: '/metauser/openapi',
        children: [
          {
            path: 'openapi',
            name: 'metauser.openapi',
            component: () => import('@/views/user/OpenApiView.vue'),
            meta: { title: '密钥管理' },
          },
        ],
      },
      {
        path: 'control',
        redirect: '/control/dashboard',
        children: [
          {
            path: 'dashboard',
            name: 'control.dashboard',
            component: () => import('@/views/control/DashboardView.vue'),
            meta: { title: '资源监控' },
          },
          {
            path: 'bootstrap',
            name: 'control.bootstrap',
            component: () => import('@/views/control/ToolsView.vue'),
            meta: { title: '常用工具' },
          },
          {
            path: 'lens/:type',
            name: 'control.lens',
            component: () => import('@/views/control/LogSearchView.vue'),
            meta: { title: '日志查询' },
          },
          {
            path: 'netmgmt',
            name: 'control.netmgmt',
            component: () => import('@/views/control/NetmgmtStandaloneView.vue'),
            meta: { title: '网络管理' },
          },
          {
            path: 'agent/resource-groups',
            name: 'control.agent.resourceGroups',
            component: () => import('@/views/agent/ResourceGroupsView.vue'),
            meta: { title: '资源组' },
          },
          {
            path: 'agent/resource-groups/:namespace/:name',
            name: 'control.agent.resourceGroupDetail',
            component: () => import('@/views/agent/ResourceGroupDetailView.vue'),
            meta: { title: '资源组详情' },
          },
          {
            path: 'agent/sessions',
            name: 'control.agent.sessions',
            component: () => import('@/views/agent/SessionsView.vue'),
            meta: { title: '会话' },
          },
          {
            path: 'agent/permissions',
            name: 'control.agent.permissions',
            component: () => import('@/views/agent/PermissionsView.vue'),
            meta: { title: '授权' },
          },
          {
            path: 'agent/change-requests',
            name: 'control.agent.changeRequests',
            component: () => import('@/views/agent/ChangeRequestsView.vue'),
            meta: { title: '变更请求' },
          },
          {
            path: 'agent/requests',
            name: 'control.agent.requests',
            component: () => import('@/views/agent/RequestsView.vue'),
            meta: { title: '请求中心' },
          },
          { path: 'crd', redirect: '/control/crd/Cluster' },
          {
            path: 'crd/:level',
            name: 'crd.list',
            component: () => import('@/views/control/CrdListView.vue'),
            meta: { title: '自定义资源' },
          },
          {
            path: 'crd/:level/:name/:version',
            name: 'crd.detail',
            component: () => import('@/views/control/CrdDetailView.vue'),
            meta: { title: '自定义资源详情' },
          },
          { path: ':workload', redirect: (to) => `/control/${to.params.workload}/list` },
          {
            path: ':workload/list',
            name: 'control.workload.list',
            component: () => import('@/views/control/ResourceListView.vue'),
            meta: { title: '资源列表' },
          },
          {
            path: ':workload/create',
            name: 'control.workload.create',
            component: () => import('@/views/control/ResourceEditorView.vue'),
            meta: { title: '创建资源' },
          },
          { path: ':workload/:instance', redirect: (to) => `/control/${to.params.workload}/${to.params.instance}/info` },
          {
            path: ':workload/:instance/edit',
            name: 'control.workload.edit',
            component: () => import('@/views/control/ResourceEditorView.vue'),
            meta: { title: '编辑资源' },
          },
          {
            path: ':workload/:instance/updateImage',
            name: 'control.workload.updateImage',
            component: () => import('@/views/control/ResourceEditorView.vue'),
            meta: { title: '滚动更新' },
          },
          {
            path: ':workload/:instance/:tab(info|pod|monitor|jobs|event|condition|log|extrnal)',
            name: 'control.workload.info',
            component: () => import('@/views/control/ResourceDetailView.vue'),
            meta: { title: '资源详情' },
          },
          {
            path: ':workload/:instance/:pod/:container',
            name: 'control.workload.containerdetail',
            component: () => import('@/views/control/ContainerDetailView.vue'),
            meta: { title: '容器详情' },
          },
        ],
      },
      {
        path: 'platform',
        meta: {},
        children: [
          {
            path: '',
            name: 'platform.home',
            component: () => import('@/views/platform/PlatformHomeView.vue'),
            meta: { title: '运维管理' },
          },
          { path: 'user', redirect: '/platform/user/list' },
          {
            path: 'user/list',
            name: 'platform.user',
            component: () => import('@/views/platform/UserListView.vue'),
            meta: { title: '用户管理' },
          },
          { path: 'role', redirect: '/platform/role/platform' },
          {
            path: 'role/:identity',
            name: 'platform.role.manage',
            component: () => import('@/views/platform/RoleListView.vue'),
            meta: { title: '角色管理' },
          },
          { path: 'tenant', redirect: '/platform/tenant/tenant' },
          {
            path: 'tenant/:tab(tenant|project|member)',
            name: 'platform.tenant',
            component: () => import('@/views/platform/TenantManagementView.vue'),
            meta: { title: '租户与项目' },
          },
          {
            path: 'bootstrap',
            name: 'platform.bootstrap',
            component: () => import('@/views/platform/QuickStartView.vue'),
            meta: { title: '快速向导' },
          },
          {
            path: 'quota',
            name: 'platform.quota',
            component: () => import('@/views/platform/QuotaView.vue'),
            meta: { title: '租户配额' },
          },
          {
            path: 'nsquota',
            name: 'platform.nsquota',
            component: () => import('@/views/platform/NamespaceManageView.vue'),
            meta: { title: '空间管理' },
          },
          {
            path: 'audit',
            name: 'platform.audit',
            component: () => import('@/views/platform/AuditView.vue'),
            meta: { title: '操作审计' },
          },
          { path: 'cluster', redirect: '/platform/cluster/list' },
          {
            path: 'cluster/list',
            name: 'platform.cluster.list',
            component: () => import('@/views/platform/ClusterListView.vue'),
            meta: { title: '集群管理' },
          },
          { path: 'cluster/:name', redirect: (to) => `/platform/cluster/${to.params.name}/info` },
          {
            path: 'cluster/:name/:tab(info|node|storageclass|persistentvolumes|network|netmgmt|monitor)',
            name: 'platform.cluster.detail',
            component: () => import('@/views/platform/ClusterDetailView.vue'),
            meta: { title: '集群详情' },
          },
          {
            path: 'cluster/:name/network/create',
            name: 'platform.cluster.detail.network.create',
            component: () => import('@/views/control/ResourceEditorView.vue'),
            meta: { title: '创建网络策略' },
          },
          {
            path: 'cluster/:name/network/edit/:namespace/:instance',
            name: 'platform.cluster.detail.network.edit',
            component: () => import('@/views/control/ResourceEditorView.vue'),
            meta: { title: '编辑网络策略' },
          },
          {
            path: 'cluster/:name/:nodename/:tab(info|pod|monitor|event)',
            name: 'platform.cluster.nodedetail',
            component: () => import('@/views/platform/NodeDetailView.vue'),
            meta: { title: '节点详情' },
          },
          { path: 'monitor', redirect: '/platform/monitor/list' },
          {
            path: 'monitor/list',
            name: 'platform.monitor.list',
            component: () => import('@/views/platform/ComponentMonitorView.vue'),
            meta: { title: '组件监控' },
          },
          {
            path: 'monitor/:dashboard',
            name: 'platform.monitor.dashboard',
            component: () => import('@/views/control/DashboardView.vue'),
            meta: { title: '组件监控' },
          },
          { path: 'PrometheusRule', redirect: '/platform/PrometheusRule/list' },
          {
            path: 'PrometheusRule/list',
            name: 'platform.PrometheusRule.list',
            component: () => import('@/views/platform/GlobalAlertRulesView.vue'),
            meta: { title: '全局告警规则' },
          },
          {
            path: 'PrometheusRule/:cluster/create',
            name: 'platform.PrometheusRule.create',
            component: () => import('@/views/platform/AlertRuleEditorView.vue'),
            meta: { title: '创建告警规则' },
          },
          {
            path: 'PrometheusRule/:cluster/:instance/edit',
            name: 'platform.PrometheusRule.edit',
            component: () => import('@/views/platform/AlertRuleEditorView.vue'),
            meta: { title: '编辑告警规则' },
          },
          {
            path: 'AlertmanagerConfig',
            name: 'platform.AlertmanagerConfig',
            component: () => import('@/views/platform/GlobalAlertConfigView.vue'),
            meta: { title: '全局告警配置' },
          },
        ],
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/error/NotFoundView.vue'),
    meta: { public: true, title: '页面不存在' },
  },
]

const router = createRouter({ history: createWebHashHistory(import.meta.env.BASE_URL), routes, scrollBehavior: () => ({ top: 0 }) })

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (to.meta.public) {
    if (to.name === 'login' && auth.isAuthenticated) return '/'
    return true
  }
  if (!auth.isAuthenticated) {
    storageLikeSaveLastLocation(to.fullPath)
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  const featureStore = useFeatureStore()
  try {
    await auth.initialize()
    if (!featureStore.loaded) await featureStore.load()
  } catch {
    storageLikeSaveLastLocation(to.fullPath)
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  const features = {
    monitoring: featureStore.monitoring,
    logseer: featureStore.logseer,
    audit: featureStore.audit,
    netmgmt: featureStore.netmgmt,
    mcp: featureStore.mcp,
  }
  if (!canAccessPath(to.path, auth.identities, features, featureStore.auditEnabled)) return { name: 'noauth' }
  const workload = typeof to.params.workload === 'string' ? to.params.workload : ''
  if (workload && !getResourceConfig(workload)) return { name: 'not-found' }
  return true
})

router.afterEach((to) => {
  const config = typeof to.params.workload === 'string' ? getResourceConfig(to.params.workload) : undefined
  const title = config ? `${config.title} · ${String(to.meta.title || '')}` : String(to.meta.title || '云原生管理平台')
  document.title = `${title} · ${import.meta.env.VITE_BRAND_NAME || 'KubeCube'}`
})

function storageLikeSaveLastLocation(fullPath: string) {
  try {
    localStorage.setItem('lastlocation', JSON.stringify(splitInternalLocation(fullPath)))
  } catch {
    /* unavailable storage */
  }
}

const unauthorizedGate = createUnauthorizedGate()
window.addEventListener('kubecube:unauthorized', () => {
  if (!unauthorizedGate()) return
  const auth = useAuthStore()
  auth.logout()
  useScopeStore().reset()
  if (router.currentRoute.value.name !== 'login') router.replace({ name: 'login' })
})

export default router
