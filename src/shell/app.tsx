import { useMessage } from '@/shell/i18n/messages'
import { useEffect, useMemo, useSyncExternalStore, useState, type ReactNode } from 'react'
import { Alert, Button, Drawer, Result, Spin } from 'antd'
import type { Context } from '@deepseek-ai/cordis'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { AntdProvider } from './antd.tsx'
import { AuthContext, type AuthState } from './auth-service.ts'
import { FeatureContext, useFeatureState } from './feature-service.ts'
import { I18nProvider, useT } from './i18n/react.tsx'
import { PageShell } from './page-shell.tsx'
import { compactNavigation, useMediaQuery } from './use-media-query.ts'
import { documentTitleFor } from '@/utils/document-title'
import { brandName } from '@/utils/brand'
import { QueryProvider } from './query.tsx'
import { ScopeContext, useScopeState } from './scope-service.ts'
import { ThemeContext } from './theme-service.ts'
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
    <I18nProvider i18n={ctx.i18n} locale={locale}>
      <AntdProvider isDark={isDark} locale={locale}>
        <QueryProvider identity={auth.user?.AccountId}>
          <AuthContext.Provider value={ctx.auth}>
            <FeatureContext.Provider value={ctx.features}>
              <ScopeContext.Provider value={ctx.scope}>
                <ThemeContext.Provider value={ctx.theme}>
                  <AppContent ctx={ctx} auth={auth} />
                </ThemeContext.Provider>
              </ScopeContext.Provider>
            </FeatureContext.Provider>
          </AuthContext.Provider>
        </QueryProvider>
      </AntdProvider>
    </I18nProvider>
  )
}

function AppContent({ ctx, auth }: { ctx: Context; auth: AuthState }) {
  const msg = useMessage()

  const t = useT()
  const router = useRouter(ctx)
  const featureState = useFeatureState()
  const scopeState = useScopeState()
  usePolicyRevision(ctx)
  const pages = useSlot(ctx, 'page')
  const resolved = ctx.router.resolve(router.path)
  const activeId = resolved?.id ?? null
  const page = pages.find((entry) => contributionKey(entry.owner, entry.id) === activeId)
  const area = page?.area ?? areaForPath(router.path)
  const compact = useMediaQuery(compactNavigation)
  const navProps = useMemo<NavMenuProps>(
    () => ({
      activate: (path) => {
        void ctx.router.navigate(path)
      },
      current: router.path,
      area,
    }),
    [area, ctx, router.path],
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

  // The tab title follows the page the operator is on. The old console set it
  // from each route's `meta.title`; the React shell never assigned it at all, so
  // every tab in every window said the same thing and two sessions could not be
  // told apart.
  useEffect(() => {
    document.title = documentTitleFor(page?.label, router.path)
  }, [page?.label, router.path, t])

  // Keep the local form mounted while it waits for a login response. Once
  // credentials are accepted, identity discovery still runs behind the gate.
  if (auth.sessionStatus === 'unknown' && (auth.user || (auth.loading && router.path !== '/login'))) {
    // A failed identity read left the session `unknown` forever, so the gate
    // showed a spinner with no way forward. `shell.retry` already existed and
    // had no caller; this is the one place it belongs.
    if (auth.user && !auth.loading && auth.error) {
      return (
        <div className="shell-session-gate" role="alert">
          <Result
            status="warning"
            title={t('shell.identity_failed_title')}
            subTitle={auth.error}
            extra={
              <Button type="primary" onClick={() => void ctx.auth.initialize().catch(() => {})}>
                {t('shell.retry')}
              </Button>
            }
          />
        </div>
      )
    }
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

  const sidebar = <Sidebar ctx={ctx} navProps={navProps} area={area} compact={compact} />
  return (
    <PageShell
      ctx={ctx}
      activeId={activeId}
      header={<Header ctx={ctx} />}
      rail={
        <Rail ctx={ctx} navProps={navProps}>
          {compact && page?.layout !== 'full-width' && sidebar}
        </Rail>
      }
      sidebar={compact ? null : sidebar}
      scopeBar={<Slot ctx={ctx} name="header.scopebar" />}
      showScope={Boolean(page?.showScope)}
      floating={<Slot ctx={ctx} name="floating" />}
    >
      {featureState.error ? (
        <Alert
          type="warning"
          title={msg('组件状态读取失败，部分入口暂不可用')}
          description={featureState.error}
          action={
            <Button loading={featureState.loading} onClick={() => void ctx.features.load()}>
              {msg('重新探测')}
            </Button>
          }
        />
      ) : null}
      {page?.showScope && (scopeState.error || scopeState.replacement) ? (
        <Alert
          type="warning"
          className={compact ? '!flex-col gap-3 [overflow-wrap:anywhere]' : undefined}
          classNames={{ actions: compact ? '!ms-0' : undefined }}
          title={scopeState.error || scopeState.replacement}
          description={msg('核对目标后再继续。可通过顶栏选择其他范围。')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button loading={scopeState.loading} onClick={() => void ctx.scope.refresh()}>
                {msg('重新读取')}
              </Button>
              {scopeState.replacement ? <Button onClick={() => ctx.scope.acceptReplacement()}>{msg('确认当前范围')}</Button> : null}
            </div>
          }
        />
      ) : page?.showScope && scopeState.loading && !scopeState.initialized ? (
        <Spin />
      ) : activeId === null ? (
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
  return (
    <>
      <div className="shell-brand">
        <span className="shell-brand-mark">K</span>
        <span>{brandName()}</span>
      </div>
      <div className="shell-header-slot">
        <Slot ctx={ctx} name="header" />
      </div>
    </>
  )
}

function Rail({ ctx, navProps, children }: { ctx: Context; navProps: NavMenuProps; children: ReactNode }) {
  const t = useT()
  const entries = useSlot(ctx, 'nav.rail')
  return (
    <nav className="shell-rail" aria-label={t('shell.nav_main_aria')}>
      {children}
      <div className="shell-rail-top">{entries.filter((entry) => (entry.order ?? 0) < 900).map(renderContribution(navProps))}</div>
      <div className="shell-rail-bottom">{entries.filter((entry) => (entry.order ?? 0) >= 900).map(renderContribution(navProps))}</div>
    </nav>
  )
}

export function Sidebar({
  ctx,
  navProps,
  area,
  compact = false,
}: {
  ctx: Context
  navProps: NavMenuProps
  area?: string
  compact?: boolean
}) {
  const t = useT()
  useFeatureState()
  usePolicyRevision(ctx)
  const narrowDesktop = useMediaQuery('(max-width: 1199px)')
  const [preference, setCollapsed] = useState(readSidebarCollapsed)
  const collapsed = preference ?? narrowDesktop
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    return ctx.router.subscribe(() => setOpen(false))
  }, [ctx, open])
  const menuItems = useSlot(ctx, 'nav.menu')
  const settingsItems = useSlot(ctx, 'nav.settings')
  const isSettings = navProps.current === '/settings' || navProps.current.startsWith('/settings/')
  const items = isSettings ? settingsItems : menuItems.filter((entry) => !entry.area || !area || entry.area === area)
  const visibleItems = useMemo(() => filterMenuItems(items, ctx), [ctx, items])
  const visible = useMemo(() => renderMenuTree(visibleItems, navProps), [navProps, visibleItems])
  const title = areaLabel(area, t)
  const menu = (
    <nav
      className="shell-sidebar-nav"
      aria-label={t('shell.nav_side_aria')}
      onClick={
        compact
          ? (event) => {
              // Group toggles keep the drawer open. Links and actions (e.g. Cloud Shell) close it.
              if (event.target instanceof Element && event.target.closest('.shell-nav-item')) setOpen(false)
            }
          : undefined
      }
    >
      {visible}
    </nav>
  )

  if (compact) {
    return (
      <>
        <button
          type="button"
          className="rail-button"
          aria-label={t('shell.nav_expand')}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <PanelLeftOpen />
        </button>
        <Drawer
          title={title}
          placement="left"
          size="min(320px, 90vw)"
          closable={false}
          extra={
            <button
              type="button"
              className="rail-button drawer-dismiss"
              aria-label={t('shell.nav_collapse')}
              onClick={() => setOpen(false)}
            >
              <PanelLeftClose />
            </button>
          }
          styles={{ body: { padding: 0 } }}
          open={open}
          onClose={() => setOpen(false)}
        >
          {menu}
        </Drawer>
      </>
    )
  }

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
    <aside className={`shell-sidebar${collapsed ? ' collapsed' : ''}`}>
      <div className="shell-sidebar-content" inert={collapsed} aria-hidden={collapsed}>
        <div className="shell-sidebar-head">
          <h2 className="shell-sidebar-title">{title}</h2>
          <button
            className="rail-button"
            title={t('shell.nav_collapse')}
            aria-label={t('shell.nav_collapse')}
            aria-expanded={true}
            onClick={toggle}
          >
            <PanelLeftClose />
          </button>
        </div>
        {menu}
      </div>
      <div className="shell-sidebar-expand">
        <button
          className="rail-button"
          title={t('shell.nav_expand')}
          aria-label={t('shell.nav_expand')}
          aria-expanded={false}
          onClick={toggle}
        >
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
  const msg = useMessage()

  const t = useT()
  return (
    <div className="shell-status-page">
      <div className="shell-status-card">
        <Result
          status={status}
          title={t(titleKey)}
          subTitle={
            <>
              <p>{t(descriptionKey)}</p>
              <p>
                {msg('账号 ·')} {ctx.auth.user?.AccountId} {msg('/ 当前身份 ·')}{' '}
                {Object.entries(ctx.auth.list().identities)
                  .filter(([, active]) => active)
                  .map(([key]) => key)
                  .join(msg('、')) || msg('普通用户')}
              </p>
              <p>
                {msg('未启用的组件 ·')}{' '}
                {Object.entries(ctx.features.list().features)
                  .filter(([, enabled]) => !enabled)
                  .map(([key]) => key)
                  .join(msg('、')) || msg('无')}
              </p>
              <Button onClick={() => void ctx.features.load()}>{msg('重新探测组件')}</Button>
            </>
          }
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
  const roots = items.filter((entry) => !entry.parentId || !ids.has(entry.parentId))
  return renderMenuNodes(roots, items, navProps, 0, new Set())
}

function renderMenuNodes(
  nodes: readonly UiContribution<NavMenuProps>[],
  all: readonly UiContribution<NavMenuProps>[],
  navProps: NavMenuProps,
  depth: number,
  ancestors: ReadonlySet<string>,
): ReactNode[] {
  return nodes.map((entry) => {
    if (ancestors.has(entry.id)) return null
    const children = all.filter((child) => child.parentId === entry.id)
    const nextAncestors = new Set(ancestors)
    nextAncestors.add(entry.id)
    const nestedAncestors = nextAncestors
    const ownerProps: NavMenuProps = {
      ...navProps,
      nested: depth > 0,
      depth,
      containsActive: entry.path
        ? navPathActive(entry, navProps.current)
        : children.some((child) => subtreeContainsActive(child, all, navProps.current, nestedAncestors)),
      children: children.length ? (
        <div className="shell-nav-children">{renderMenuNodes(children, all, navProps, depth + 1, nestedAncestors)}</div>
      ) : undefined,
    }
    return <Contribution key={contributionKey(entry.owner, entry.id)} entry={entry} ownerProps={ownerProps} />
  })
}

function subtreeContainsActive(
  entry: UiContribution<NavMenuProps>,
  all: readonly UiContribution<NavMenuProps>[],
  current: string,
  ancestors: ReadonlySet<string>,
): boolean {
  if (ancestors.has(entry.id)) return false
  if (navPathActive(entry, current)) return true
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(entry.id)
  return all.filter((child) => child.parentId === entry.id).some((child) => subtreeContainsActive(child, all, current, nextAncestors))
}

function navPathActive({ path, activePaths }: UiContribution<NavMenuProps>, current: string): boolean {
  if (!path) return false
  if (activePaths?.includes(current)) return true
  const base = path.endsWith('/list') ? path.slice(0, -5) : path
  return current === path || (Boolean(base) && current.startsWith(`${base}/`))
}

export function filterMenuItems(items: readonly UiContribution<NavMenuProps>[], ctx: Context): UiContribution<NavMenuProps>[] {
  const childrenByParent = new Map<string, UiContribution<NavMenuProps>[]>()
  for (const entry of items) {
    if (!entry.parentId) continue
    const children = childrenByParent.get(entry.parentId) ?? []
    children.push(entry)
    childrenByParent.set(entry.parentId, children)
  }
  const visible = new Map<string, boolean>()
  const visiting = new Set<string>()
  const isVisible = (entry: UiContribution<NavMenuProps>): boolean => {
    const cached = visible.get(entry.id)
    if (cached !== undefined) return cached
    if (visiting.has(entry.id)) return false
    visiting.add(entry.id)
    const pathAllowed = !entry.path || ctx.policy.canAccessPath(entry.path)
    const children = childrenByParent.get(entry.id) ?? []
    const result = pathAllowed && (!children.length || Boolean(entry.path) || children.some(isVisible))
    visiting.delete(entry.id)
    visible.set(entry.id, result)
    return result
  }
  return items.filter(isVisible)
}

function readSidebarCollapsed(): boolean | undefined {
  try {
    const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
    return saved === null ? undefined : saved === '1'
  } catch {
    return undefined
  }
}

function areaForPath(path: string): string | undefined {
  if (
    path === '/control/agent' ||
    path.startsWith('/control/agent/') ||
    path === '/control/agentenv' ||
    path.startsWith('/control/agentenv/') ||
    path === '/control/baseline' ||
    path.startsWith('/control/baseline/')
  )
    return 'workspace'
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
