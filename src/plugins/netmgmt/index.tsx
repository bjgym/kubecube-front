import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Typography } from 'antd'
import { Network } from 'lucide-react'
import { NavItem } from '../shared'
import { useScopeState } from '@/shell/scope-service'
import { NetmgmtConsole } from './NetmgmtConsole'

function NetmgmtStandalonePage({ ctx }: { ctx: Context }) {
  const scope = useScopeState()
  if (!scope.cluster) {
    return <Alert type="warning" showIcon message="请先选择集群" description="网络管理需要明确的目标集群；当前作用域没有可用集群。" />
  }
  return <NetmgmtConsole ctx={ctx} cluster={scope.cluster} namespace={scope.namespace || undefined} />
}

function NetmgmtClusterTab({ ctx, cluster }: { ctx: Context; cluster: string }) {
  return (
    <div>
      <Typography.Text type="secondary" className="mb-3 block">
        该视图固定为集群作用域，网络策略编排与真实写入均需完整覆盖预览。
      </Typography.Text>
      <NetmgmtConsole ctx={ctx} cluster={cluster} namespace={undefined} />
    </div>
  )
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
      component: (navProps) => <NavItem navProps={navProps} path="/control/netmgmt" label="网络管理" icon={Network} />,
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
      component: ({ cluster }) => <NetmgmtClusterTab ctx={ctx} cluster={cluster} />,
    })
  },
}
