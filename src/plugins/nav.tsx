import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Tooltip } from 'antd'
import { Boxes, LayoutDashboard, Settings, Shield } from 'lucide-react'
import type { ComponentType } from 'react'
import { hasAnyRole, managerRoles, platformLanding } from '@/config/access.ts'
import { useAuthState } from '@/shell/auth-service.ts'
import { useFeatureState } from '@/shell/feature-service.ts'
import { useT } from '@/shell/i18n/react.tsx'
import { ALL_NAMESPACES, useScopeState } from '@/shell/scope-service.ts'
import type { NavMenuProps } from '@/shell/ui-service.ts'

interface RailDefinition {
  id: string
  order: number
  labelKey: string
  area: 'workspace' | 'control' | 'platform' | 'settings'
  icon: ComponentType<{ className?: string }>
}

const RAILS: RailDefinition[] = [
  { id: 'rail-workspace', order: 10, labelKey: 'nav.workspace', area: 'workspace', icon: LayoutDashboard },
  { id: 'rail-control', order: 20, labelKey: 'nav.control', area: 'control', icon: Boxes },
  { id: 'rail-platform', order: 30, labelKey: 'nav.platform', area: 'platform', icon: Shield },
  { id: 'rail-settings', order: 920, labelKey: 'nav.settings', area: 'settings', icon: Settings },
]

function scopedPath(path: string, scope: Record<string, string>): string {
  const params = new URLSearchParams(scope)
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function scopeQuery(scope: ReturnType<typeof useScopeState>): Record<string, string> {
  const values = {
    tenant: scope.tenant,
    project: scope.project,
    cluster: scope.cluster,
    namespace: scope.allNamespaces ? ALL_NAMESPACES : scope.namespace,
  }
  return Object.fromEntries(
    (['tenant', 'project', 'cluster', 'namespace'] as const).flatMap((key) => (values[key] ? [[key, values[key]]] : [])),
  )
}

function RailButton({ definition, navProps }: { definition: RailDefinition; navProps: NavMenuProps }) {
  const t = useT()
  const auth = useAuthState()
  const features = useFeatureState()
  const scope = useScopeState()
  if (definition.area === 'platform' && !hasAnyRole(auth.identities, managerRoles)) return null
  const Icon = definition.icon
  const active = navProps.area
    ? definition.area === navProps.area
    : definition.area === 'workspace'
      ? navProps.current === '/' || navProps.current === '/namespace'
      : navProps.current === `/${definition.area}` || navProps.current.startsWith(`/${definition.area}/`)
  const path =
    definition.area === 'platform'
      ? platformLanding(auth.identities)
      : definition.area === 'control'
        ? scopedPath(features.features.monitoring ? '/control/dashboard' : '/control/deployments/list', scopeQuery(scope))
        : definition.area === 'workspace'
          ? scopedPath('/namespace', scopeQuery(scope))
          : '/settings/openapi'
  return (
    <Tooltip title={t(definition.labelKey)} placement="right">
      <button
        className={`rail-button rail-btn${active ? ' active' : ''}`}
        type="button"
        aria-label={t(definition.labelKey)}
        aria-current={active ? 'page' : undefined}
        onClick={() => navProps.activate(path)}
      >
        {active ? (
          <span className="rail-active">
            <Icon className="rail-active-icon" />
          </span>
        ) : (
          <Icon className="rail-icon" />
        )}
      </button>
    </Tooltip>
  )
}

export const navPlugin: Plugin.Object<void> = {
  name: 'kubecube-nav',
  inject: ['ui', 'auth', 'features', 'scope', 'router'],
  apply(ctx: Context) {
    for (const definition of RAILS) {
      ctx.ui.place('nav.rail', {
        id: definition.id,
        order: definition.order,
        component: (navProps) => <RailButton definition={definition} navProps={navProps} />,
      })
    }
  },
}
