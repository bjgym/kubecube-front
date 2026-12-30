import type { Plugin } from '@deepseek-ai/cordis'
import { lazy, Suspense } from 'react'
import { History, Layers, Package, Server, ShieldCheck, ShipWheel } from 'lucide-react'
import { msg } from '@/shell/i18n/messages'
import { LoadingState } from '@/shell/components/feedback'
import { NavGroup, NavItem } from '../shared'
import { paths, type View } from './routes'

const HelmPage = lazy(() => import('./HelmPage'))

export const helmPlugin: Plugin.Object<void> = {
  name: 'kubecube-helm',
  inject: ['ui', 'auth', 'scope', 'router', 'policy', 'theme', 'features'],
  apply(ctx) {
    const groups = [
      { id: 'workspace-helm', area: 'workspace', label: () => msg('Helm 管理'), icon: ShipWheel, order: 24.5 },
      { id: 'platform-helm', area: 'platform', label: () => msg('Helm 治理'), icon: ShipWheel, order: 25 },
    ]
    for (const group of groups) {
      ctx.ui.place('nav.menu', {
        id: group.id,
        order: group.order,
        area: group.area,
        component: (props) => <NavGroup navProps={props} label={group.label()} icon={group.icon} expandActive />,
      })
    }
    const pages: [View, () => string, typeof Package][] = [
      ['releases', () => msg('发布实例'), Layers],
      ['charts', () => msg('Chart 目录'), Package],
      ['changes', () => msg('变更记录'), History],
      ['repositories', () => msg('Chart 仓库'), Server],
      ['policy', () => msg('授权与审批'), ShieldCheck],
    ]
    pages.forEach(([view, label, icon], index) => {
      const path = paths[view],
        platform = path.startsWith('/platform/'),
        group = groups[platform ? 1 : 0]
      ctx.ui.place('nav.menu', {
        id: 'helm-' + view,
        order: index + 10,
        area: group.area,
        parentId: group.id,
        label: label(),
        path,
        component: (props) => <NavItem navProps={props} label={label()} path={path} icon={icon} />,
      })
      ctx.ui.place('page', {
        id: 'helm-' + view,
        path,
        area: group.area,
        label: label(),
        showScope: !platform,
        component: () => (
          <Suspense fallback={<LoadingState />}>
            <HelmPage ctx={ctx} view={view} />
          </Suspense>
        ),
      })
    })
    ctx.router.registerRedirect('/control/helm', paths.releases)
    ctx.router.registerRedirect('/platform/helm', paths.repositories)
  },
}
