import { Context, Service } from '@deepseek-ai/cordis'
import type { ComponentType, ReactNode } from 'react'
import type { PagePolicy } from '@/config/policy'

export type MountFn<P = unknown> = (container: HTMLElement, ownerProps: P) => () => void

export interface UiContribution<P = unknown> {
  owner: string
  id: string
  order?: number
  component?: ComponentType<P>
  mount?: MountFn<P>
  area?: 'workspace' | 'control' | 'platform' | 'settings' | string
  parentId?: string
  label?: string
  path?: string
  /** Additional exact paths that highlight this menu item without changing its destination or access policy. */
  activePaths?: readonly string[]
  layout?: 'default' | 'full-width' | 'bare'
  showScope?: boolean
  policy?: PagePolicy
  tabKey?: string
}

export interface NavMenuProps {
  activate: (path: string) => void
  current: string
  /** The navigation area the current page belongs to. */
  area?: string
  children?: ReactNode
  nested?: boolean
  depth?: number
  containsActive?: boolean
}

export interface PageProps {
  route: string
  params: Record<string, string>
}

export interface SlotMap {
  header: UiContribution<Record<string, never>>
  'header.account-menu': UiContribution<{ close: () => void }>
  'nav.rail': UiContribution<NavMenuProps>
  'nav.menu': UiContribution<NavMenuProps>
  'nav.settings': UiContribution<NavMenuProps>
  'header.scopebar': UiContribution<Record<string, never>>
  page: UiContribution<PageProps>
  'cluster.detail.tab': UiContribution<{ cluster: string }>
  floating: UiContribution<Record<string, never>>
}

export type SlotName = keyof SlotMap
export type SlotProps<K extends SlotName> = SlotMap[K] extends UiContribution<infer P> ? P : never
export type ContributionInput<P> = Omit<UiContribution<P>, 'owner'>

export function contributionKey(owner: string, id: string): string {
  return `${owner}:${id}`
}

const EMPTY: readonly UiContribution<any>[] = Object.freeze([])

export class UiService extends Service {
  static readonly provide = 'ui'

  private readonly slots = new Map<SlotName, Map<string, UiContribution<any>>>()
  private readonly snapshots = new Map<SlotName, readonly UiContribution<any>[]>()
  private readonly listeners = new Set<() => void>()

  constructor(ctx: Context) {
    super(ctx, 'ui')
  }

  place<K extends SlotName>(slot: K, contribution: ContributionInput<SlotProps<K>>): () => void {
    if (Boolean(contribution.component) === Boolean(contribution.mount)) {
      throw new Error(`[ui] contribution "${contribution.id}" must define exactly one of component or mount`)
    }
    if (slot === 'page' && !contribution.path) {
      throw new Error(`[ui] page contribution "${contribution.id}" must declare path`)
    }
    const owner = this.ctx.fiber?.runtime?.name ?? 'root'
    const entry: UiContribution<any> = { ...contribution, owner }
    const key = contributionKey(owner, entry.id)
    let bucket = this.slots.get(slot)
    if (!bucket) {
      bucket = new Map()
      this.slots.set(slot, bucket)
    }
    bucket.set(key, entry)
    this.notify()

    const dispose = this.ctx.effect(() => {
      const pagePath = slot === 'page' ? entry.path : undefined
      const removeRoute = pagePath ? this.ctx.root.router?.register(key, pagePath, entry.order ?? 0) : undefined
      const removePolicy = pagePath && entry.policy ? this.ctx.root.policy?.register(pagePath, entry.policy) : undefined
      return () => {
        const isCurrent = bucket!.get(key) === entry
        if (isCurrent) bucket!.delete(key)
        if (isCurrent) removeRoute?.()
        if (isCurrent) removePolicy?.()
        this.notify()
      }
    }, `ui:${slot}:${key}`)

    return () => {
      void dispose()
    }
  }

  list<K extends SlotName>(slot: K): readonly UiContribution<SlotProps<K>>[] {
    const cached = this.snapshots.get(slot)
    if (cached) return cached as readonly UiContribution<SlotProps<K>>[]
    const fresh = this.compute(slot) as readonly UiContribution<SlotProps<K>>[]
    this.snapshots.set(slot, fresh)
    return fresh
  }

  get<K extends SlotName>(slot: K, key: string): UiContribution<SlotProps<K>> | undefined {
    return this.slots.get(slot)?.get(key) as UiContribution<SlotProps<K>> | undefined
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private compute(slot: SlotName): readonly UiContribution<any>[] {
    const bucket = this.slots.get(slot)
    if (!bucket?.size) return EMPTY
    return [...bucket.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
  }

  private notify(): void {
    this.snapshots.clear()
    for (const listener of this.listeners) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    ui: UiService
  }
}
