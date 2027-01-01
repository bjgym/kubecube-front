import { useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { message, Avatar, Drawer, Dropdown, Segmented, Select, Tag, Tooltip } from 'antd'
import { Monitor, Moon, RefreshCw, Sun, UserRound, X } from 'lucide-react'
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { scopeChangePath, type ScopeField } from '@/router/scope-transition'
import { compactNavigation, useMediaQuery } from '@/shell/use-media-query'
import { useAuthState } from '@/shell/auth-service.ts'
import { useT } from '@/shell/i18n/react.tsx'
import type { Locale } from '@/shell/i18n/i18n-service.ts'
import { Slot } from '@/shell/slot.tsx'
import { ALL_NAMESPACES, useScopeState, type ScopeState } from '@/shell/scope-service.ts'
import type { ThemeMode } from '@/shell/theme-service.ts'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { clusterIsRestricted } from '@/domain/cluster-grain'
import { clusterTargetOption, namespaceTargetOption } from '@/domain/cluster-target'
import type { RoleIdentities, UserAccount, KubeResource, ClusterInfo } from '@/types/api'
import './header.css'

function roleLabel(t: ReturnType<typeof useT>, identities: RoleIdentities): string {
  if (identities.platformAdmin) return t('header.role_platform_admin')
  if (identities.tenantAdmin) return t('header.role_tenant_admin')
  if (identities.projectAdmin) return t('header.role_project_admin')
  return t('header.role_platform_user')
}

function displayName(user: UserAccount): string {
  return user.AccountDisplayName || user.AccountId || 'U'
}

function AccountControl({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const t = useT()
  const auth = useAuthState()
  const [open, setOpen] = useState(false)
  const close = useMemo(() => () => setOpen(false), [])
  const accountMenuProps = useMemo(() => ({ close }), [close])

  if (!auth.user) return null
  const name = displayName(auth.user)
  const accountLabel = roleLabel(t, auth.identities)
  const logout = () => {
    ctx.auth.logout()
    ctx.scope.reset()
    void ctx.router.navigate('/login')
  }

  return (
    <Dropdown
      trigger={['click']}
      open={open}
      onOpenChange={setOpen}
      menu={{
        items: [
          {
            key: 'profile',
            disabled: true,
            label: (
              <div className="header-account-panel">
                <strong>{name}</strong>
                <div className="text-xs text-ink-sub">{accountLabel}</div>
              </div>
            ),
          },
          { type: 'divider' },
          {
            key: 'account-menu',
            label: <Slot ctx={ctx} name="header.account-menu" ownerProps={accountMenuProps} />,
          },
          { type: 'divider' },
          {
            key: 'logout',
            danger: true,
            label: msg('安全退出'),
          },
        ],
        onClick: ({ key }) => {
          if (key === 'logout') logout()
        },
      }}
    >
      <button className="header-account-button" type="button" aria-label={t('header.account_menu')}>
        <Avatar size={28} icon={<UserRound size={14} />}>
          {name.slice(0, 1).toUpperCase()}
        </Avatar>
        <span className="header-account-copy">
          <strong>{name}</strong>
          <small>{accountLabel}</small>
        </span>
      </button>
    </Dropdown>
  )
}

function HeaderContent({ ctx }: { ctx: Context }) {
  const t = useT()
  const themeMode = useSyncExternalStore(
    (listener) => ctx.theme.subscribe(listener),
    () => ctx.theme.mode,
  )

  return (
    <div className="header-controls">
      {import.meta.env.VITE_USE_MOCK === 'true' ? <Tag color={toneTagColor('warning')}>Mock</Tag> : null}
      <Segmented
        size="small"
        value={themeMode}
        onChange={(value) => {
          ctx.theme.setMode(value as ThemeMode)
          void message.info(
            value === 'system' ? t('header.theme_system') : value === 'dark' ? t('header.theme_dark') : t('header.theme_light'),
          )
        }}
        options={[
          {
            value: 'light',
            label: (
              <Tooltip title={t('header.theme_light')}>
                <span aria-label={t('header.theme_light')}>
                  <Sun size={14} />
                </span>
              </Tooltip>
            ),
          },
          {
            value: 'dark',
            label: (
              <Tooltip title={t('header.theme_dark')}>
                <span aria-label={t('header.theme_dark')}>
                  <Moon size={14} />
                </span>
              </Tooltip>
            ),
          },
          {
            value: 'system',
            label: (
              <Tooltip title={t('header.theme_system')}>
                <span aria-label={t('header.theme_system')}>
                  <Monitor size={14} />
                </span>
              </Tooltip>
            ),
          },
        ]}
      />
      <Segmented
        size="small"
        value={ctx.i18n.locale}
        onChange={(value) => ctx.i18n.setLocale(value as Locale)}
        options={[
          { value: 'zh-Hans', label: '中文' },
          {
            value: 'en',
            label: (
              <Tooltip title="English">
                <span>EN</span>
              </Tooltip>
            ),
          },
        ]}
        aria-label={t('header.language')}
      />
      <AccountControl ctx={ctx} />
    </div>
  )
}

function resourceLabel(item: KubeResource): string {
  const spec = item.spec as Record<string, unknown> | undefined
  return String(spec?.displayName || item.metadata.name)
}

function clusterLabel(item: ClusterInfo): string {
  return item.clusterDisplayName || item.annotations?.['cluster.kubecube.io/cn-name'] || item.clusterName
}

/**
 * The space overview lists spaces across visible clusters and deliberately has
 * its own cluster filter. On that page the shared bar owns only the
 * tenant/project choice; showing cluster and namespace selectors there made two
 * controls claim the same job while neither of the two actually filtered the
 * list.
 */
function useRouterPath(ctx: Context): string {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.path,
  )
}

function ScopeFields({
  ctx,
  scope,
  drawer = false,
  tenantProjectOnly = false,
  tenantOnly = false,
}: {
  ctx: Context
  scope: ScopeState
  drawer?: boolean
  tenantProjectOnly?: boolean
  tenantOnly?: boolean
}) {
  const msg = useMessage()

  const t = useT()
  const currentCluster = scope.clusters.find((item) => item.clusterName === scope.cluster)
  const restrictedNamespace = clusterIsRestricted(currentCluster)
  const set = (field: 'tenant' | 'project' | 'cluster' | 'namespace', value: string) => {
    if (field === 'tenant') void ctx.scope.setTenant(value)
    if (field === 'project') void ctx.scope.setProject(value)
    if (field === 'cluster') void ctx.scope.setCluster(value)
    if (field === 'namespace') void ctx.scope.setNamespace(value)
  }
  const currentPath = ctx.router.path
  const route = { path: currentPath, params: ctx.router.resolve(currentPath)?.params }
  const field = (
    key: ScopeField,
    label: ReactNode,
    value: string,
    options: Array<{ label: ReactNode; value: string; disabled?: boolean; title?: string }>,
    disabled: boolean,
    onChange: (value: string) => void,
  ) => (
    <label className={drawer ? 'scope-drawer-field' : 'scope-select'}>
      {drawer ? <span>{label}</span> : <span className="scope-select-label">{label}</span>}
      <Select
        aria-label={typeof label === 'string' ? label : undefined}
        value={value || undefined}
        placeholder={typeof label === 'string' ? label : ''}
        loading={scope.loading}
        disabled={disabled || scope.loading}
        options={options.map((item) => {
          const path = scopeChangePath(key, route)
          if (item.value === value || path === currentPath) return item
          const next = path === '/namespace' ? msg('空间总览') : path
          return { ...item, title: [item.title, msg('切换后前往 {{0}}', next)].filter(Boolean).join(' · ') }
        })}
        onChange={onChange}
        showSearch
        optionFilterProp="label"
        popupMatchSelectWidth={false}
      />
    </label>
  )

  return (
    <>
      {field(
        'tenant',
        t('header.scope_tenant'),
        scope.tenant,
        scope.tenants.map((item) => ({ label: resourceLabel(item), value: item.metadata.name })),
        false,
        (value) => set('tenant', value),
      )}
      {tenantOnly
        ? null
        : field(
            'project',
            t('header.scope_project'),
            scope.project,
            scope.projects.map((item) => ({ label: resourceLabel(item), value: item.metadata.name })),
            !scope.tenant,
            (value) => set('project', value),
          )}
      {tenantOnly || tenantProjectOnly ? null : (
        <>
          {field(
            'cluster',
            t('header.scope_cluster'),
            scope.cluster,
            scope.clusters.map((item) =>
              clusterTargetOption(item, `${clusterLabel(item)}${clusterIsRestricted(item) ? msg('（受限）') : ''}`),
            ),
            false,
            (value) => set('cluster', value),
          )}
          {field(
            'namespace',
            t('header.scope_namespace'),
            scope.allNamespaces ? ALL_NAMESPACES : scope.namespace,
            [
              { label: t('header.scope_all_namespaces'), value: ALL_NAMESPACES },
              ...scope.namespaces.map((item) =>
                namespaceTargetOption(item, `${item.metadata.name}${restrictedNamespace ? msg('（受限）') : ''}`),
              ),
            ],
            !scope.cluster,
            (value) => set('namespace', value),
          )}
        </>
      )}
    </>
  )
}

function ScopeBar({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const t = useT()
  const scope = useScopeState()
  const mobile = useMediaQuery(compactNavigation)
  const currentPath = useRouterPath(ctx)
  const tenantOnly = currentPath === '/control/agentenv/llm'
  const tenantProjectOnly = currentPath === '/namespace'
  const [drawerOpen, setDrawerOpen] = useState(false)
  const currentCluster = scope.clusters.find((item) => item.clusterName === scope.cluster)
  const currentTenant = scope.tenants.find((item) => item.metadata.name === scope.tenant)
  const currentProject = scope.projects.find((item) => item.metadata.name === scope.project)
  const restricted = clusterIsRestricted(currentCluster)
  const clusterText = currentCluster
    ? clusterTargetOption(currentCluster, `${clusterLabel(currentCluster)}${restricted ? msg('（受限）') : ''}`).label
    : scope.cluster || t('header.scope_unselected')
  const namespaceText = scope.namespace
    ? `${scope.namespace}${restricted ? msg('（受限）') : ''}`
    : scope.allNamespaces
      ? t('header.scope_all_namespaces')
      : t('header.scope_unselected')
  const summary = tenantOnly
    ? currentTenant
      ? resourceLabel(currentTenant)
      : t('header.scope_unselected')
    : tenantProjectOnly
      ? `${currentTenant ? resourceLabel(currentTenant) : t('header.scope_unselected')} / ${
          currentProject ? resourceLabel(currentProject) : t('header.scope_unselected')
        }`
      : `${clusterText} / ${namespaceText}`

  return (
    <>
      <div className="scope-bar" aria-label={t('header.scope')}>
        <ScopeFields ctx={ctx} scope={scope} tenantProjectOnly={tenantProjectOnly} tenantOnly={tenantOnly} />
        <Tooltip title={t('header.scope_refresh')}>
          <button
            className="rail-button"
            type="button"
            aria-label={t('header.scope_refresh')}
            disabled={scope.loading}
            onClick={() => void ctx.scope.refresh()}
          >
            <RefreshCw size={14} />
          </button>
        </Tooltip>
      </div>
      <button className="scope-mobile-trigger" type="button" aria-label={t('header.scope')} onClick={() => setDrawerOpen(true)}>
        <span>{summary}</span>
        <span aria-label={t('header.theme_system')}>
          <Monitor size={14} />
        </span>
      </button>
      <Drawer
        title={t('header.scope')}
        placement="bottom"
        size={tenantOnly ? 'min(320px, 90dvh)' : tenantProjectOnly ? 'min(395px, 90dvh)' : 'min(620px, 90dvh)'}
        open={mobile && drawerOpen}
        onClose={() => setDrawerOpen(false)}
        closable={{ placement: 'end' }}
        closeIcon={<X size={18} />}
      >
        <div className="mb-3 break-all text-xs text-ink-sub" data-test="scope-identity">
          <div>
            {t('header.scope_tenant')} · {currentTenant ? resourceLabel(currentTenant) : ''} ({scope.tenant || '—'})
          </div>
          {!tenantOnly && (
            <div>
              {t('header.scope_project')} · {currentProject ? resourceLabel(currentProject) : ''} ({scope.project || '—'})
            </div>
          )}
          {!tenantOnly && !tenantProjectOnly && (
            <>
              <div>
                {t('header.scope_cluster')} · {clusterText} ({scope.cluster || '—'})
              </div>
              <div>
                {t('header.scope_namespace')} · {namespaceText}
              </div>
            </>
          )}
        </div>
        <div className="scope-drawer-fields">
          <ScopeFields ctx={ctx} scope={scope} drawer tenantProjectOnly={tenantProjectOnly} tenantOnly={tenantOnly} />
        </div>
      </Drawer>
    </>
  )
}

export const headerPlugin: Plugin.Object<void> = {
  name: 'kubecube-header',
  inject: ['ui', 'auth', 'scope', 'theme', 'i18n', 'router'],
  apply(ctx: Context) {
    ctx.ui.place('header', {
      id: 'header-controls',
      order: 10,
      component: () => <HeaderContent ctx={ctx} />,
    })
    ctx.ui.place('header.scopebar', {
      id: 'scope-bar',
      component: () => <ScopeBar ctx={ctx} />,
    })
  },
}
