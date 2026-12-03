import { useEffect, useMemo, useSyncExternalStore, useState, type ReactNode } from 'react'
import { Button, Result, Spin } from 'antd'
import type { Context } from '@deepseek-ai/cordis'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { AntdProvider } from './antd.tsx'
import { AuthContext, type AuthState } from './auth-service.ts'
import { FeatureContext, useFeatureState } from './feature-service.ts'
import { I18nProvider, useT } from './i18n/react.tsx'
import { PageShell } from './page-shell.tsx'
import { QueryProvider } from './query.tsx'
import { ScopeContext } from './scope-service.ts'
import { Contribution, Slot, useSlot } from './slot.tsx'
import { contributionKey, type NavMenuProps, type PageProps, type UiContribution } from './ui-service.ts'
import './tokens.css'
import './tailwind.css'
import './app.css'

const SIDEBAR_COLLAPSED_KEY = 'kubecube-cordis.sidebar-collapsed'

function useRouter(ctx: Context) {
  return useSyncExternalStore(
    (listener) => ctx.router.subscribe(listener),
    () => ctx.router.list(),
  )
}

function useAuth(ctx: Context): AuthState {
  return useSyncExternalStore(
    (listener) => ctx.auth.subscribe(listener),
    () => ctx.auth.list(),
  )
}

function useTheme(ctx: Context) {
  return useSyncExternalStore(
    (listener) => ctx.theme.subscribe(listener),
    () => ctx.theme.isDark,
  )
}

function useLocale(ctx: Context) {
  return useSyncExternalStore(
    (listener) => ctx.i18n.subscribe(listener),
    () => ctx.i18n.locale,
  )
}

function usePolicyRevision(ctx: Context) {
  return useSyncExternalStore(
    (listener) => ctx.policy.subscribe(listener),
    () => ctx.policy.revisionValue(),
  )
}

export function App({ ctx }: { ctx: Context }) {
  const auth = useAuth(ctx)
  const isDark = useTheme(ctx)
  const locale = useLocale(ctx)
  return (
    <I18nProvider i18n={ctx.i18n}>
      <AntdProvider isDark={isDark} locale={locale}>
        <QueryProvider identity={auth.user?.AccountId}>
          <AuthContext.Provider value={ctx.auth}>
            <FeatureContext.Provider value={ctx.features}>
              <ScopeContext.Provider value={ctx.scope}>
                <AppContent ctx={ctx} auth={auth} />
              </ScopeContext.Provider>
            </FeatureContext.Provider>
          </AuthContext.Provider>
        </QueryProvider>
      </AntdProvider>
    </I18nProvider>
  )
}

function AppContent({ ctx, auth }: { ctx: Context; auth: AuthState }) {
  const t = useT()
  const router = useRouter(ctx)
  useFeatureState()
  usePolicyRevision(ctx)
  const pages = useSlot(ctx, 'page')
  const resolved = ctx.router.resolve(router.path)
  const activeId = resolved?.id ?? null
  const page = pages.find((entry) => contributionKey(entry.owner, entry.id) === activeId)
  const area = page?.area ?? areaForPath(router.path)
  const navProps = useMemo<NavMenuProps>(
    () => ({
      activate: (path) => {
        void ctx.router.navigate(path)
      },
      current: router.path,
    }),
    [ctx, router.path],
  )
  const pageProps = useMemo<PageProps>(() => ({ route: router.path, params: resolved?.params ?? {} }), [resolved?.params, router.path])

  useEffect(() => {
    void ctx.auth.initialize().catch(() => {})
  }, [ctx])

  useEffect(() => {
    if (auth.sessionStatus !== 'authenticated') {
      ctx.features.reset()
      ctx.scope.reset()
      return
    }
    void ctx.features.load()
    void ctx.scope.initialize()
  }, [auth.sessionStatus, ctx])

  useEffect(() => {
    if (auth.sessionStatus === 'unauthenticated' && router.path !== '/login') {
      const next = encodeURIComponent(`${router.path}${router.query}`)
      void ctx.router.replace(`/login?next=${next}`, { force: true })
    }
  }, [auth.sessionStatus, ctx, router.path, router.query])

  useEffect(() => {
    if (auth.sessionStatus !== 'authenticated') return
    const redirect = ctx.router.redirectTarget(`${router.path}${router.query}`)
    if (redirect) void ctx.router.navigate(redirect)
  }, [auth.sessionStatus, ctx, router.path, router.query])

  useEffect(() => {
    if (router.path !== '/' || activeId) return
    const landing = ctx.router.landingPath()
    if (landing) void ctx.router.replace(landing)
  }, [activeId, ctx, router.path])

  if (auth.sessionStatus === 'unknown' && (auth.loading || auth.user)) {
    return (
      <div className="shell-session-gate" role="status">
        <Spin size="large" />
        <span>{t('shell.loading')}</span>
      </div>
    )
  }

  if (auth.sessionStatus === 'unauthenticated' && router.path !== '/login') {
    return (
      <div className="shell-session-gate" role="status">
        <Spin size="large" />
        <span>{t('shell.redirecting_login')}</span>
      </div>
    )
  }

  return (
    <PageShell
      ctx={ctx}
      activeId={activeId}
      header={<Header ctx={ctx} />}
      rail={<Rail ctx={ctx} navProps={navProps} />}
      sidebar={<Sidebar ctx={ctx} navProps={navProps} page={page} area={area} />}
      scopeBar={<Slot ctx={ctx} name="header.scopebar" />}
      showScope={Boolean(page?.showScope)}
      floating={<Slot ctx={ctx} name="floating" />}
    >
      {activeId === null ? (
        <StatusPage status="404" titleKey="shell.not_found" descriptionKey="shell.not_found_description" ctx={ctx} />
      ) : !ctx.policy.canAccessPath(router.path) ? (
        <StatusPage status="403" titleKey="shell.forbidden_title" descriptionKey="shell.forbidden_description" ctx={ctx} />
      ) : (
        <Slot ctx={ctx} name="page" activeId={activeId} ownerProps={pageProps} />
      )}
    </PageShell>
  )
}

function Header({ ctx }: { ctx: Context }) {
  const t = useT()
  return (
    <>
      <div className="shell-brand">
        <span className="shell-brand-mark">K</span>
        <span>{t('shell.brand')}</span>
      </div>
      <div className="shell-header-slot">
        <Slot ctx={ctx} name="header" />
      </div>
    </>
  )
}

function Rail({ ctx, navProps }: { ctx: Context; navProps: NavMenuProps }) {
  const t = useT()
  const entries = useSlot(ctx, 'nav.rail')
  return (
    <nav className="shell-rail" aria-label={t('shell.nav_main_aria')}>
      <div className="shell-rail-top">{entries.filter((entry) => (entry.order ?? 0) < 900).map(renderContribution(navProps))}</div>
      <div className="shell-rail-bottom">{entries.filter((entry) => (entry.order ?? 0) >= 900).map(renderContribution(navProps))}</div>
    </nav>
  )
}

export function Sidebar({
  ctx,
  navProps,
  page,
  area,
}: {
  ctx: Context
  navProps: NavMenuProps
  page?: UiContribution<PageProps>
  area?: string
}) {
  const t = useT()
  useFeatureState()
  usePolicyRevision(ctx)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const menuItems = useSlot(ctx, 'nav.menu')
  const settingsItems = useSlot(ctx, 'nav.settings')
  const isSettings = navProps.current === '/settings' || navProps.current.startsWith('/settings/')
  const items = isSettings ? settingsItems : menuItems.filter((entry) => !entry.area || !area || entry.area === area)
  const visibleItems = useMemo(() => filterMenuItems(items, ctx), [ctx, items])
  const visible = useMemo(() => renderMenuTree(visibleItems, navProps), [navProps, visibleItems])
  const title =
    page?.label ||
    visibleItems.find((entry) => navProps.current === entry.path)?.label ||
    (isSettings ? t('shell.nav_settings') : areaLabel(area, t))

  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // Persistence is optional.
    }
  }

  return (
    <aside className={`shell-sidebar${collapsed ? ' collapsed' : ''}`} aria-hidden={collapsed}>
      <div className="shell-sidebar-content">
        <div className="shell-sidebar-head">
          <h1 className="shell-sidebar-title">{title}</h1>
          <button className="rail-button" title={t('shell.nav_collapse')} aria-label={t('shell.nav_collapse')} onClick={toggle}>
            <PanelLeftClose />
          </button>
        </div>
        <nav className="shell-sidebar-nav" aria-label={t('shell.nav_side_aria')}>
          {visible}
        </nav>
      </div>
      <div className="shell-sidebar-expand">
        <button className="rail-button" title={t('shell.nav_expand')} aria-label={t('shell.nav_expand')} onClick={toggle}>
          <PanelLeftOpen />
        </button>
      </div>
    </aside>
  )
}

function StatusPage({
  ctx,
  status,
  titleKey,
  descriptionKey,
}: {
  ctx: Context
  status: '403' | '404'
  titleKey: string
  descriptionKey: string
}) {
  const t = useT()
  return (
    <div className="shell-status-page">
      <div className="shell-status-card">
        <Result
          status={status}
          title={t(titleKey)}
          subTitle={t(descriptionKey)}
          extra={
            <Button type="primary" onClick={() => void ctx.router.navigate(ctx.router.landingPath() ?? '/')}>
              {t('shell.back_home')}
            </Button>
          }
        />
      </div>
    </div>
  )
}

function renderContribution(navProps: NavMenuProps) {
  return (entry: UiContribution<NavMenuProps>) => (
    <Contribution key={contributionKey(entry.owner, entry.id)} entry={entry} ownerProps={navProps} />
  )
}

function renderMenuTree(items: readonly UiContribution<NavMenuProps>[], navProps: NavMenuProps): ReactNode[] {
  const ids = new Set(items.map((entry) => entry.id))
  return items
    .filter((entry) => !entry.parentId || !ids.has(entry.parentId))
    .map((entry) => {
      const children = items.filter((child) => child.parentId === entry.id)
      const ownerProps: NavMenuProps = {
        ...navProps,
        nested: Boolean(entry.parentId),
        children: children.length ? (
          <div className="shell-nav-children">
            {children.map((child) => (
              <Contribution key={contributionKey(child.owner, child.id)} entry={child} ownerProps={{ ...navProps, nested: true }} />
            ))}
          </div>
        ) : undefined,
      }
      return <Contribution key={contributionKey(entry.owner, entry.id)} entry={entry} ownerProps={ownerProps} />
    })
}

export function filterMenuItems(items: readonly UiContribution<NavMenuProps>[], ctx: Context): UiContribution<NavMenuProps>[] {
  const accessible = items.filter((entry) => !entry.path || ctx.policy.canAccessPath(entry.path))
  const groups = new Set(
    items.filter((entry) => !entry.path && items.some((child) => child.parentId === entry.id)).map((entry) => entry.id),
  )
  return accessible.filter((entry) => !groups.has(entry.id) || accessible.some((child) => child.parentId === entry.id))
}

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function areaForPath(path: string): string | undefined {
  if (path.startsWith('/control')) return 'control'
  if (path.startsWith('/platform')) return 'platform'
  if (path.startsWith('/settings')) return 'settings'
  if (path === '/namespace' || path === '/') return 'workspace'
  return undefined
}

function areaLabel(area: string | undefined, t: ReturnType<typeof useT>): string {
  if (area === 'workspace') return t('shell.area_workspace')
  if (area === 'control') return t('shell.area_control')
  if (area === 'platform') return t('shell.area_platform')
  if (area === 'settings') return t('shell.area_settings')
  return t('shell.area_workspace')
}

declare global {
  interface Window {
    __kubecube?: {
      ctx: Context
      plugins: Context['plugins']
      runtimePlugins: Context['runtimePlugins']
    }
  }
}
