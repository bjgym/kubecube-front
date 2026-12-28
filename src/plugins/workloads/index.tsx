import { msg } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Cloud, FileCode2, HardDrive, KeyRound, Network, Package, Workflow } from 'lucide-react'
import { NavGroup, NavItem } from '../shared'
import { ContainerDetailPage } from './ContainerDetailPage'
import { WorkloadDetailContribution } from './ResourceDetailPage'
import { WorkloadEditorContribution } from './ResourceEditorPage'
import { WorkloadListContribution } from './ResourceListPage'

const resourceHints: Record<string, string> = {
  deployments: '无状态应用',
  statefulsets: '有状态应用',
  daemonsets: '节点守护进程',
  cronjobs: '定时任务',
  jobs: '一次性任务',
  pods: '容器组',
  services: '服务',
  ingresses: '入口路由',
  configmaps: '配置项',
  secrets: '凭据',
}
const WORKLOADS = [
  ['deployments', 'Deployments'],
  ['statefulsets', 'StatefulSets'],
  ['daemonsets', 'DaemonSets'],
  ['cronjobs', 'CronJobs'],
  ['jobs', 'Jobs'],
  ['pods', 'Pods'],
] as const

const NETWORK_RESOURCES = [
  ['services', 'Services'],
  ['ingresses', 'Ingresses'],
] as const

const CONFIG_RESOURCES = [
  ['configmaps', 'ConfigMaps'],
  ['secrets', 'Secrets'],
] as const

export const workloadsPlugin: Plugin.Object<void> = {
  name: 'kubecube-workloads',
  inject: ['ui', 'scope', 'auth', 'router', 'actions', 'theme'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-cloud-env',
      order: 20,
      area: 'control',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('云环境')} icon={Cloud} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-workloads',
      order: 20,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('工作负载')} icon={Workflow} />,
    })
    for (const [key, label] of WORKLOADS) {
      ctx.ui.place('nav.menu', {
        id: `ctrl-${key}`,
        order: 20,
        area: 'control',
        parentId: 'ctrl-workloads',
        label,
        path: `/control/${key}/list`,
        component: (navProps) => (
          <NavItem navProps={navProps} path={`/control/${key}/list`} label={label} hint={resourceHints[key]} icon={Package} />
        ),
      })
    }
    ctx.ui.place('nav.menu', {
      id: 'ctrl-network',
      order: 30,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('服务与发现')} icon={Network} />,
    })
    for (const [key, label] of NETWORK_RESOURCES) {
      ctx.ui.place('nav.menu', {
        id: `ctrl-${key}`,
        order: 30,
        area: 'control',
        parentId: 'ctrl-network',
        label,
        path: `/control/${key}/list`,
        component: (navProps) => (
          <NavItem navProps={navProps} path={`/control/${key}/list`} label={label} hint={resourceHints[key]} icon={Cloud} />
        ),
      })
    }
    ctx.ui.place('nav.menu', {
      id: 'ctrl-pvc',
      order: 40,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      label: '存储声明',
      path: '/control/persistentvolumeclaims/list',
      component: (navProps) => (
        <NavItem navProps={navProps} path="/control/persistentvolumeclaims/list" label={msg('存储声明')} icon={HardDrive} />
      ),
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-config',
      order: 50,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('配置中心')} icon={KeyRound} />,
    })
    for (const [key, label] of CONFIG_RESOURCES) {
      ctx.ui.place('nav.menu', {
        id: `ctrl-${key}`,
        order: 50,
        area: 'control',
        parentId: 'ctrl-config',
        label,
        path: `/control/${key}/list`,
        component: (navProps) => (
          <NavItem navProps={navProps} path={`/control/${key}/list`} label={label} hint={resourceHints[key]} icon={FileCode2} />
        ),
      })
    }

    ctx.router.registerRedirect('/control/:workload', '/control/:workload/list')
    // The old console linked a resource without a tab straight to its info tab.
    ctx.router.registerRedirect('/control/:workload/:instance', '/control/:workload/:instance/info')
    ctx.ui.place('page', {
      id: 'workload-list',
      order: 200,
      path: '/control/:workload/list',
      area: 'control',
      showScope: true,
      component: (props) => <WorkloadListContribution ctx={ctx} params={props.params} />,
    })
    ctx.ui.place('page', {
      id: 'workload-create',
      order: 201,
      path: '/control/:workload/create',
      area: 'control',
      showScope: true,
      component: (props) => <WorkloadEditorContribution ctx={ctx} params={props.params} />,
    })
    ctx.ui.place('page', {
      id: 'workload-edit',
      order: 202,
      path: '/control/:workload/:instance/edit',
      area: 'control',
      showScope: true,
      component: (props) => <WorkloadEditorContribution ctx={ctx} params={props.params} />,
    })
    ctx.ui.place('page', {
      id: 'workload-update-image',
      order: 203,
      path: '/control/:workload/:instance/updateImage',
      area: 'control',
      showScope: true,
      component: (props) => <WorkloadEditorContribution ctx={ctx} params={props.params} updateImage />,
    })
    ctx.ui.place('page', {
      id: 'workload-detail',
      order: 204,
      path: '/control/:workload/:instance/:tab',
      area: 'control',
      showScope: true,
      component: (props) => <WorkloadDetailContribution ctx={ctx} params={props.params} />,
    })
    ctx.ui.place('page', {
      id: 'workload-container',
      order: 205,
      path: '/control/:workload/:instance/:pod/:container',
      area: 'control',
      showScope: true,
      component: (props) => (
        <ContainerDetailPage ctx={ctx} podName={props.params.pod || props.params.instance} containerName={props.params.container || ''} />
      ),
    })
  },
}
