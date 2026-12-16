import { Context, Service } from '@deepseek-ai/cordis'
import { bindNavigationAdapter, type NavigationOptions } from './navigate.ts'

export interface RouterState {
  path: string
  query: string
}

export interface RouteResolution {
  id: string
  params: Record<string, string>
  slugSkipped?: boolean
}

export type NavigationKind = 'push' | 'replace' | 'pop'

export interface LeaveGuardRequest {
  path: string
  query: string
  kind: NavigationKind
}

export type LeaveGuard = (request: LeaveGuardRequest) => boolean | Promise<boolean>

interface RouteEntry {
  id: string
  pattern: string
  segments: string[]
  order: number
}

interface RedirectEntry {
  from: string
  to: string
  segments: string[]
  order: number
}

interface NormalizedLocation extends RouterState {
  full: string
}

const HISTORY_INDEX = '__kubecube_route_index'
const EMPTY_PARAMS: Record<string, string> = Object.freeze({})

export class RouterService extends Service {
  static readonly provide = 'router'

  private entries: RouteEntry[] = []
  private readonly redirects: RedirectEntry[] = []
  private landingPathOverride: string | null = null
  private snapshot: RouterState = Object.freeze({ path: '', query: '' })
  private readonly listeners = new Set<() => void>()
  private readonly leaveGuards = new Map<string, LeaveGuard>()
  private navigationSeq = 0
  private historyIndex = 0
  private restoringPopstate = false
  private pendingGuard: { key: string; promise: Promise<boolean> } | null = null

  constructor(ctx: Context) {
    super(ctx, 'router')
    this.snapshot = this.readLocation()
    const currentIndex = this.readHistoryIndex()
    if (currentIndex === null) {
      history.replaceState({ ...(history.state ?? {}), [HISTORY_INDEX]: 0 }, '', location.href)
    } else {
      this.historyIndex = currentIndex
    }
    window.addEventListener('popstate', this.handlePopstate)
    const unbind = bindNavigationAdapter({
      navigate: (path, options) => this.navigate(path, options),
      replace: (path, options) => this.replace(path, options),
    })
    ctx.effect(() => () => {
      window.removeEventListener('popstate', this.handlePopstate)
      unbind()
      this.leaveGuards.clear()
      this.listeners.clear()
    })
  }

  get path(): string {
    return this.snapshot.path
  }

  get search(): string {
    return this.snapshot.query
  }

  list(): RouterState {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  register(id: string, path: string, order = 0): () => void {
    const pattern = normalizePath(path)
    this.entries = this.entries.filter((entry) => entry.id !== id)
    const entry: RouteEntry = { id, pattern, segments: splitPath(pattern), order }
    this.entries.push(entry)
    const dispose = this.ctx.effect(() => () => {
      const index = this.entries.indexOf(entry)
      if (index >= 0) this.entries.splice(index, 1)
    })
    return () => {
      void dispose()
    }
  }

  unregister(id: string): void {
    this.entries = this.entries.filter((entry) => entry.id !== id)
  }

  registerRedirect(from: string, to: string): () => void {
    const normalized = normalizePath(from)
    const entry: RedirectEntry = {
      from: normalized,
      to: normalizePath(to),
      segments: splitPath(normalized),
      order: this.redirects.length,
    }
    this.redirects.push(entry)
    const dispose = this.ctx.effect(() => () => {
      const index = this.redirects.indexOf(entry)
      if (index >= 0) this.redirects.splice(index, 1)
    })
    return () => {
      void dispose()
    }
  }

  redirectTarget(path: string): string | null {
    const normalized = this.normalize(path, { preserveQuery: false })
    const redirected = this.applyRedirects(normalized)
    return redirected.full === normalized.full ? null : redirected.full
  }

  registerLeaveGuard(id: string, guard: LeaveGuard): () => void {
    this.leaveGuards.set(id, guard)
    const dispose = this.ctx.effect(() => () => {
      if (this.leaveGuards.get(id) === guard) this.leaveGuards.delete(id)
    })
    return () => {
      void dispose()
    }
  }

  navigate(path: string, options: NavigationOptions = {}): Promise<boolean> {
    return this.requestNavigation(path, 'push', options)
  }

  replace(path: string, options: NavigationOptions = {}): Promise<boolean> {
    return this.requestNavigation(path, 'replace', options)
  }

  setLandingPath(path: string): void {
    this.landingPathOverride = normalizePath(path)
  }

  landingPath(): string | null {
    if (this.landingPathOverride && this.entries.some((entry) => entry.pattern === this.landingPathOverride)) {
      return this.landingPathOverride
    }
    return this.firstRegisteredPath()
  }

  firstRegisteredPath(): string | null {
    return this.entries.find((entry) => !isAuthRoute(entry.pattern))?.pattern ?? null
  }

  registeredPaths(): string[] {
    return this.entries.map((entry) => entry.pattern).filter((path) => !isAuthRoute(path))
  }

  resolve(path: string): RouteResolution | null {
    const direct = this.resolveSegments(path)
    if (direct) return direct
    const segments = splitPath(path)
    if (segments.length > 1) {
      const hit = this.resolveSegments(`/${segments.slice(1).join('/')}`)
      return hit ? { ...hit, slugSkipped: true } : null
    }
    return null
  }

  private requestNavigation(path: string, kind: 'push' | 'replace', options: NavigationOptions): Promise<boolean> {
    const target = this.applyRedirects(this.normalize(path, options))
    if (target.full === `${location.pathname}${location.search}`) return Promise.resolve(true)
    const request = ++this.navigationSeq
    if (options.force || this.leaveGuards.size === 0) {
      if (kind === 'push') this.commitPush(target)
      else this.commitReplace(target)
      return Promise.resolve(true)
    }
    return this.confirmAndCommit(target, kind, request)
  }

  private normalize(path: string, options: NavigationOptions): NormalizedLocation {
    const queryStart = path.indexOf('?')
    const pathname = normalizePath(queryStart >= 0 ? path.slice(0, queryStart) : path)
    const explicitQuery = queryStart >= 0 ? path.slice(queryStart) : ''
    const query = explicitQuery || (options.preserveQuery === false ? '' : location.search)
    return { path: pathname, query, full: `${pathname}${query}` }
  }

  private applyRedirects(initial: NormalizedLocation): NormalizedLocation {
    let current = initial
    const seen = new Set<string>()
    for (let count = 0; count < 10; count += 1) {
      if (seen.has(current.full)) break
      seen.add(current.full)
      // A registered page is more specific than a parameterized legacy redirect.
      // This keeps `/control/dashboard` from becoming `/control/dashboard/list`
      // when `/control/:workload` has a list redirect.
      if (this.resolveSegments(current.path)) break
      const redirect = this.redirects
        .map((entry) => ({ entry, params: matchSegments(entry.segments, splitPath(current.path)) }))
        .filter((item): item is { entry: RedirectEntry; params: Record<string, string> } => item.params !== null)
        .sort((a, b) => staticSegments(b.entry.segments) - staticSegments(a.entry.segments) || a.entry.order - b.entry.order)[0]
      if (!redirect) break
      const queryStart = redirect.entry.to.indexOf('?')
      const targetPath = substitutePath(queryStart >= 0 ? redirect.entry.to.slice(0, queryStart) : redirect.entry.to, redirect.params)
      // A redirect that names its own query keys (an old tab path landing on
      // `?tab=approvals&approval=change`) still has to carry the current scope
      // and page query: dropping them would turn a bookmarked workspace link
      // into a bare page.
      const targetQuery = queryStart >= 0 ? mergeSearch(current.query, redirect.entry.to.slice(queryStart)) : current.query
      current = { path: targetPath, query: targetQuery, full: `${targetPath}${targetQuery}` }
    }
    return current
  }

  private async confirmAndCommit(target: NormalizedLocation, kind: 'push' | 'replace', request: number): Promise<boolean> {
    const allowed = await this.confirmLeave(target, kind)
    if (!allowed || request !== this.navigationSeq) return false
    if (kind === 'push') this.commitPush(target)
    else this.commitReplace(target)
    return true
  }

  private confirmLeave(target: RouterState, kind: NavigationKind): Promise<boolean> {
    if (!this.leaveGuards.size) return Promise.resolve(true)
    const key = `${kind}:${target.path}${target.query}`
    if (this.pendingGuard?.key === key) return this.pendingGuard.promise
    const promise = this.evaluateLeaveGuards(target, kind)
    this.pendingGuard = { key, promise }
    void promise.finally(() => {
      if (this.pendingGuard?.promise === promise) this.pendingGuard = null
    })
    return promise
  }

  private async evaluateLeaveGuards(target: RouterState, kind: NavigationKind): Promise<boolean> {
    for (const guard of [...this.leaveGuards.values()]) {
      try {
        if (!(await guard({ path: target.path, query: target.query, kind }))) return false
      } catch {
        return false
      }
    }
    return true
  }

  private resolveSegments(path: string): RouteResolution | null {
    const segments = splitPath(path)
    let best:
      | {
          entry: RouteEntry
          params: Record<string, string>
          staticCount: number
        }
      | undefined

    for (const entry of this.entries) {
      const params = matchSegments(entry.segments, segments)
      if (!params) continue
      const staticCount = staticSegments(entry.segments)
      if (!best || staticCount > best.staticCount || (staticCount === best.staticCount && entry.order < best.entry.order)) {
        best = { entry, params, staticCount }
      }
    }
    return best ? { id: best.entry.id, params: best.params || EMPTY_PARAMS } : null
  }

  private commitPush(target: NormalizedLocation): void {
    const next = this.historyIndex + 1
    history.pushState({ ...(history.state ?? {}), [HISTORY_INDEX]: next }, '', target.full)
    this.historyIndex = next
    this.setPath(target.path, target.query)
  }

  private commitReplace(target: NormalizedLocation): void {
    history.replaceState({ ...(history.state ?? {}), [HISTORY_INDEX]: this.historyIndex }, '', target.full)
    this.setPath(target.path, target.query)
  }

  private handlePopstate = (): void => {
    const target = this.readLocation()
    const targetIndex = this.readHistoryIndex()
    if (this.restoringPopstate) {
      this.restoringPopstate = false
      if (targetIndex !== null) this.historyIndex = targetIndex
      return
    }
    const previous = this.snapshot
    const previousIndex = this.historyIndex
    const request = ++this.navigationSeq
    if (!this.leaveGuards.size) {
      this.commitPop(target, targetIndex)
      return
    }
    void this.confirmLeave(target, 'pop').then((allowed) => {
      if (request !== this.navigationSeq) return
      if (allowed) this.commitPop(target, targetIndex)
      else this.restorePop(previous, previousIndex, targetIndex)
    })
  }

  private commitPop(target: RouterState, targetIndex: number | null): void {
    if (targetIndex === null) {
      history.replaceState({ ...(history.state ?? {}), [HISTORY_INDEX]: this.historyIndex }, '', `${target.path}${target.query}`)
    } else {
      this.historyIndex = targetIndex
    }
    this.setPath(target.path, target.query)
  }

  private restorePop(previous: RouterState, previousIndex: number, targetIndex: number | null): void {
    if (targetIndex !== null && targetIndex !== previousIndex) {
      this.restoringPopstate = true
      try {
        history.go(previousIndex - targetIndex)
        return
      } catch {
        this.restoringPopstate = false
      }
    }
    history.replaceState({ ...(history.state ?? {}), [HISTORY_INDEX]: previousIndex }, '', `${previous.path}${previous.query}`)
    this.historyIndex = previousIndex
  }

  private readLocation(): RouterState {
    return Object.freeze({ path: location.pathname, query: location.search })
  }

  private readHistoryIndex(): number | null {
    const value = history.state?.[HISTORY_INDEX]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  private setPath(path: string, query: string): void {
    this.snapshot = Object.freeze({ path, query })
    for (const listener of this.listeners) listener()
  }
}

function normalizePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return normalized || '/'
}

function mergeSearch(base: string, overlay: string): string {
  const params = new URLSearchParams(base.replace(/^\?/, ''))
  for (const [key, value] of new URLSearchParams(overlay.replace(/^\?/, ''))) params.set(key, value)
  const next = params.toString()
  return next ? `?${next}` : ''
}

function splitPath(path: string): string[] {
  return normalizePath(path.split('?')[0] || '/')
    .split('/')
    .filter(Boolean)
}

function staticSegments(segments: string[]): number {
  return segments.filter((segment) => !segment.startsWith(':')).length
}

function matchSegments(pattern: string[], path: string[]): Record<string, string> | null {
  if (pattern.length !== path.length) return null
  const params: Record<string, string> = {}
  for (let index = 0; index < pattern.length; index += 1) {
    const expected = pattern[index]
    const received = path[index]
    if (!expected || !received) return null
    if (expected.startsWith(':')) {
      try {
        params[expected.slice(1)] = decodeURIComponent(received)
      } catch {
        params[expected.slice(1)] = received
      }
    } else if (expected !== received) {
      return null
    }
  }
  return params
}

function substitutePath(path: string, params: Record<string, string>): string {
  return normalizePath(path.replace(/:([A-Za-z0-9_]+)/g, (_match, key: string) => params[key] ?? ''))
}

function isAuthRoute(path: string): boolean {
  return path === '/login' || path.startsWith('/login/')
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    router: RouterService
  }
}
