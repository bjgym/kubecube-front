import { Context, Service } from '@deepseek-ai/cordis'
import type { Plugin } from '@deepseek-ai/cordis'
import type { FeatureKey } from '@/config/policy'

export interface DeclaredPlugin {
  name: string
  label: string
  plugin: Plugin
  feature?: FeatureKey
  core?: boolean
  disabledByDefault?: boolean
  locked?: boolean
}

export interface PluginStatus {
  name: string
  label: string
  active: boolean
  core: boolean
  locked: boolean
  feature?: FeatureKey
}

const STORE_KEY = 'kubecube-cordis.disabled-plugins'

export class PluginManagerService extends Service {
  static readonly provide = 'plugins'

  private readonly declared: DeclaredPlugin[] = []
  private readonly fibers = new Map<string, Awaited<ReturnType<Context['plugin']>>>()
  private readonly listeners = new Set<() => void>()
  private readonly disabled: Set<string>
  private snapshot: readonly PluginStatus[] = Object.freeze([])

  constructor(ctx: Context) {
    super(ctx, 'plugins')
    this.disabled = new Set(this.load())
    this.refresh()
  }

  declare(list: DeclaredPlugin[]): void {
    for (const entry of list) {
      if (this.declared.some((item) => item.name === entry.name)) {
        throw new Error(`[plugins] duplicate declaration: ${entry.name}`)
      }
      this.declared.push(entry)
      if (entry.disabledByDefault && !this.disabled.has(entry.name)) this.disabled.add(entry.name)
    }
    this.refresh()
  }

  async mountAll(): Promise<void> {
    for (const entry of this.declared) {
      if (this.disabled.has(entry.name) || this.fibers.has(entry.name)) continue
      await this.mount(entry)
    }
  }

  list(): readonly PluginStatus[] {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  isActive(name: string): boolean {
    return this.fibers.has(name)
  }

  has(name: string): boolean {
    return this.declared.some((entry) => entry.name === name)
  }

  async activate(name: string): Promise<void> {
    const entry = this.declared.find((item) => item.name === name)
    if (!entry || entry.locked || this.fibers.has(name)) return
    await this.mount(entry)
    this.disabled.delete(name)
    this.persist()
    this.refresh()
  }

  async deactivate(name: string): Promise<void> {
    const entry = this.declared.find((item) => item.name === name)
    if (!entry || entry.core || entry.locked) return
    const fiber = this.fibers.get(name)
    if (!fiber) return
    this.fibers.delete(name)
    await fiber.dispose()
    this.disabled.add(name)
    this.persist()
    this.refresh()
  }

  async remove(name: string): Promise<void> {
    const index = this.declared.findIndex((entry) => entry.name === name)
    if (index < 0) return
    const entry = this.declared[index]!
    if (entry.core || entry.locked) return
    if (this.fibers.has(name)) await this.deactivate(name)
    this.declared.splice(index, 1)
    this.disabled.delete(name)
    this.persist()
    this.refresh()
  }

  private async mount(entry: DeclaredPlugin): Promise<void> {
    const fiber = this.ctx.root.plugin(entry.plugin)
    try {
      await fiber
    } catch (error) {
      await fiber.dispose().catch(() => {})
      throw error
    }
    this.fibers.set(entry.name, fiber)
    this.refresh()
  }

  private refresh(): void {
    this.snapshot = Object.freeze(
      this.declared.map((entry) => ({
        name: entry.name,
        label: entry.label,
        active: this.fibers.has(entry.name),
        core: Boolean(entry.core),
        locked: Boolean(entry.locked),
        feature: entry.feature,
      })),
    )
    for (const listener of this.listeners) listener()
  }

  private load(): string[] {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]')
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify([...this.disabled]))
    } catch {
      // Plugin state still applies for the current session.
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    plugins: PluginManagerService
  }
}
