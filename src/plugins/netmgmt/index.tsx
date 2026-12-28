import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Spin } from 'antd'
import { Network } from 'lucide-react'
import { NavItem } from '../shared'
import { useScopeState } from '@/shell/scope-service'
import { NetmgmtConsole } from './NetmgmtConsole'

function NetmgmtStandalonePage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const scope = useScopeState()
  // The cluster resolves before the namespace. A transient empty namespace
  // must never start a cluster-wide query or expose the cluster editor.
  if (scope.loading) return <Spin aria-label={msg('正在加载工作空间')} />
  if (scope.error) return <Alert type="warning" showIcon title={msg('工作空间加载失败')} description={scope.error} />
  if (!scope.cluster) {
    return <Alert type="warning" showIcon title={msg('请先选择集群')} description={msg('当前工作空间没有可用集群。')} />
  }
  if (!scope.namespace && !scope.allNamespaces) return <Alert type="info" showIcon title={msg('请选择要查看的命名空间')} />
  return <NetmgmtConsole ctx={ctx} cluster={scope.cluster} namespace={scope.namespace || undefined} />
}

export const netmgmtPlugin: Plugin.Object<void> = {
  name: 'kubecube-netmgmt',
  inject: ['ui', 'auth', 'scope', 'router', 'policy'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-netmgmt',
      order: 90,
      area: 'control',
      label: '网络管理',
      path: '/control/netmgmt',
      component: (navProps) => <NavItem navProps={navProps} path="/control/netmgmt" label={msg('网络管理')} icon={Network} />,
    })

    ctx.ui.place('page', {
      id: 'netmgmt-page',
      order: 90,
      path: '/control/netmgmt',
      area: 'control',
      label: '网络管理',
      showScope: true,
      policy: { feature: 'netmgmt', requiresManager: true },
      component: () => <NetmgmtStandalonePage ctx={ctx} />,
    })

    ctx.ui.place('cluster.detail.tab', {
      id: 'netmgmt-cluster-tab',
      order: 70,
      tabKey: 'netmgmt',
      label: '网络管理',
      component: ({ cluster }) => <NetmgmtConsole ctx={ctx} cluster={cluster} embedded />,
    })
  },
}
