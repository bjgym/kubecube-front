import type { Plugin } from '@deepseek-ai/cordis'
import { lazy, Suspense } from 'react'
import { ShipWheel } from 'lucide-react'
import { msg } from '@/shell/i18n/messages'
import { LoadingState } from '@/shell/components/feedback'
import { NavItem } from '../shared'
import { paths, type View } from './routes'

const HelmPage = lazy(() => import('./HelmPage'))

export const helmPlugin: Plugin.Object<void> = {
  name: 'kubecube-helm',
  inject: ['ui', 'auth', 'scope', 'router', 'policy', 'theme', 'features'],
  apply(ctx) {
    const label = msg('Helm 管理')
    ctx.ui.place('nav.menu', {
      id: 'workspace-helm',
      parentId: 'ctrl-baseline',
      order: 60,
      area: 'workspace',
      path: paths.releases,
      label,
      component: (props) => <NavItem navProps={props} path={paths.releases} label={label} icon={ShipWheel} />,
    })
    for (const view of Object.keys(paths) as View[]) {
      const path = paths[view]
      ctx.ui.place('page', {
        id: 'helm-' + view,
        path,
        area: 'workspace',
        label,
        showScope: true,
        component: () => (
          <Suspense fallback={<LoadingState />}>
            <HelmPage ctx={ctx} view={view} />
          </Suspense>
        ),
      })
    }
    ctx.router.registerRedirect('/control/helm', paths.releases)
  },
}
