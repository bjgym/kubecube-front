import { msg } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Database, FolderLock, Grid3X3, Server } from 'lucide-react'
import { NavGroup, NavItem } from '../shared'
import { ClusterDetailPage } from './ClusterDetailPage'
import { ClusterListPage } from './ClusterListPage'
import { NamespaceManagePage } from './NamespaceManagePage'
import { NodeDetailPage } from './NodeDetailPage'
import { QuotaManagePage } from './QuotaManagePage'

export const platformClusterPlugin: Plugin.Object<void> = {
  name: 'kubecube-platform-cluster',
  inject: ['ui', 'auth', 'scope', 'features', 'policy', 'router', 'theme'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'plat-res',
      order: 20,
      area: 'platform',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('资源管理')} icon={Grid3X3} />,
    })
    const items = [
      { id: 'plat-cluster', label: '集群管理', path: '/platform/cluster/list', icon: Server },
      { id: 'plat-nsquota', label: '空间管理', path: '/platform/nsquota', icon: FolderLock },
      { id: 'plat-quota', label: '租户配额', path: '/platform/quota', icon: Database },
    ]
    for (const item of items) {
      ctx.ui.place('nav.menu', {
        id: item.id,
        order: 20,
        area: 'platform',
        parentId: 'plat-res',
        label: item.label,
        path: item.path,
        component: (navProps) => <NavItem navProps={navProps} path={item.path} label={item.label} icon={item.icon} />,
      })
    }

    ctx.router.registerRedirect('/platform/cluster', '/platform/cluster/list')
    ctx.router.registerRedirect('/platform/cluster/:name', '/platform/cluster/:name/info')
    // Node detail moved under a `node` segment; the old four-segment shape
    // carried the tab with it, so the old path lands on the new page.
    ctx.router.registerRedirect('/platform/cluster/:name/:nodename/:tab', '/platform/cluster/:name/node/:nodename')

    ctx.ui.place('page', {
      id: 'platform-cluster-list',
      order: 20,
      path: '/platform/cluster/list',
      area: 'platform',
      label: '集群管理',
      component: () => <ClusterListPage ctx={ctx} />,
    })
    ctx.ui.place('page', {
      id: 'platform-cluster-detail',
      order: 21,
      path: '/platform/cluster/:name/:tab',
      area: 'platform',
      label: '集群详情',
      component: (props) => <ClusterDetailPage ctx={ctx} clusterName={props.params.name} activeTab={props.params.tab} />,
    })
    ctx.ui.place('page', {
      id: 'platform-node-detail',
      order: 22,
      path: '/platform/cluster/:name/node/:nodeName',
      area: 'platform',
      label: '节点详情',
      component: (props) => <NodeDetailPage ctx={ctx} clusterName={props.params.name} nodeName={props.params.nodeName} />,
    })
    ctx.ui.place('page', {
      id: 'platform-nsquota',
      order: 23,
      path: '/platform/nsquota',
      area: 'platform',
      label: '空间管理',
      component: () => <NamespaceManagePage ctx={ctx} />,
    })
    ctx.ui.place('page', {
      id: 'platform-quota',
      order: 24,
      path: '/platform/quota',
      area: 'platform',
      label: '租户配额',
      component: () => <QuotaManagePage ctx={ctx} />,
    })
  },
}
