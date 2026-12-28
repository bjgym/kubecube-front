import { msg } from '@/shell/i18n/messages'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Plugin } from '@deepseek-ai/cordis'

export interface InstalledPlugin {
  url: string
  name: string
  label: string
  installedAt: number
  transient?: boolean
  error?: string
}

export type RuntimeLoader = (url: string) => Promise<unknown>

const STORE_KEY = 'kubecube-cordis.runtime-plugins'

export class RuntimePluginService extends Service {
  static readonly provide = 'runtimePlugins'

  private readonly items: InstalledPlugin[]
  private readonly listeners = new Set<() => void>()
  private snapshot: readonly InstalledPlugin[] = Object.freeze([])
  private readonly modules = new Map<string, NamedObjectPlugin>()
  private loader: RuntimeLoader

  constructor(ctx: Context, loader?: RuntimeLoader) {
    super(ctx, 'runtimePlugins')
    this.loader =
      loader ??
      ((url) => {
        if (!this.modules.size || !this.items.some((item) => item.url === url && this.modules.has(item.name)))
          return import(/* @vite-ignore */ url)
        const update = new URL(url, location.href)
        update.searchParams.set('kubecube-update', String(Date.now()))
        return import(/* @vite-ignore */ update.href)
      })
    this.items = this.load()
    this.rebuildSnapshot()
  }

  setLoader(loader: RuntimeLoader): void {
    this.loader = loader
  }

  list(): readonly InstalledPlugin[] {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async install(url: string): Promise<InstalledPlugin> {
    const normalized = normalizeUrl(url)
    const sameUrl = this.items.find((entry) => entry.url === normalized)
    const previous = sameUrl && this.modules.get(sameUrl.name)

    let loaded: unknown
    try {
      loaded = await this.loader(normalized)
    } catch (error) {
      throw new Error(msg('插件加载失败：{{0}}', errorMessage(error)), { cause: error })
    }
    const plugin = extractPlugin(loaded)
    validatePlugin(plugin)

    const rootPlugins = this.ctx.root.plugins
    if (sameUrl && plugin.name !== sameUrl.name) throw new Error(msg('更新插件名称不匹配，保留原插件') + ' ' + sameUrl.name)
    if ((rootPlugins.has(plugin.name) && !previous) || this.items.some((entry) => entry !== sameUrl && entry.name === plugin.name)) {
      throw new Error(msg('插件名冲突：{{0}} 已存在', plugin.name))
    }

    const entry: InstalledPlugin = {
      url: normalized,
      name: plugin.name,
      label: plugin.name,
      installedAt: Date.now(),
    }
    const wasActive = rootPlugins.isActive(entry.name)
    if (previous) await rootPlugins.remove(entry.name)
    try {
      rootPlugins.declare([{ name: entry.name, label: entry.label, plugin }])
      await rootPlugins.activate(entry.name)
    } catch (error) {
      await rootPlugins.remove(entry.name).catch(() => {})
      if (previous && sameUrl) {
        rootPlugins.declare([{ name: sameUrl.name, label: sameUrl.label, plugin: previous }])
        if (wasActive) await rootPlugins.activate(sameUrl.name)
      }
      throw new Error(msg('插件激活失败：{{0}}', errorMessage(error)), { cause: error })
    }
    this.modules.set(entry.name, plugin)
    if (sameUrl) this.items.splice(this.items.indexOf(sameUrl), 1, entry)
    else this.items.push(entry)
    this.persist()
    this.notify()
    return entry
  }

  async uninstall(name: string): Promise<void> {
    const index = this.items.findIndex((entry) => entry.name === name)
    if (index < 0) return
    if (this.modules.has(name)) await this.ctx.root.plugins.remove(name)
    this.modules.delete(name)
    this.items.splice(index, 1)
    this.persist()
    this.notify()
  }

  async restoreAll(): Promise<void> {
    const rootPlugins = this.ctx.root.plugins
    let changed = false
    for (const entry of [...this.items]) {
      if (this.modules.has(entry.name)) continue
      let registered = false
      try {
        if (rootPlugins.has(entry.name)) throw new Error(msg('已有同名插件，未覆盖') + ' ' + entry.name)
        const loaded = await this.loader(entry.url)
        const plugin = extractPlugin(loaded)
        validatePlugin(plugin)
        if (plugin.name !== entry.name) {
          throw new Error(msg("插件格式不匹配：期望 name='{{0}}'", entry.name))
        }
        if (rootPlugins.has(entry.name)) throw new Error(msg('已有同名插件，未覆盖') + ' ' + entry.name)
        rootPlugins.declare([{ name: entry.name, label: entry.label, plugin }])
        registered = true
        await rootPlugins.activate(entry.name)
        this.modules.set(entry.name, plugin)
        if (entry.error) {
          delete entry.error
          changed = true
        }
      } catch (error) {
        const message = errorMessage(error)
        console.warn(`[runtimePlugins] restore failed for ${entry.url}:`, error)
        if (registered) await rootPlugins.remove(entry.name).catch(() => {})
        if (entry.error !== message) {
          entry.error = message
          changed = true
        }
      }
    }
    if (changed) this.notify()
  }

  private rebuildSnapshot(): void {
    this.snapshot = Object.freeze([...this.items])
  }

  private notify(): void {
    this.rebuildSnapshot()
    for (const listener of this.listeners) listener()
  }

  private load(): InstalledPlugin[] {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      if (!raw) return []
      const value = JSON.parse(raw)
      if (!Array.isArray(value)) return []
      return value.filter(
        (entry): entry is InstalledPlugin =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof entry.url === 'string' &&
          typeof entry.name === 'string' &&
          typeof entry.label === 'string' &&
          typeof entry.installedAt === 'number',
      )
    } catch {
      return []
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.items.filter((entry) => !entry.transient)))
    } catch {
      // The loaded plugin remains active for this session.
    }
  }
}

function extractPlugin(module: unknown): Plugin {
  if (!module || typeof module !== 'object') throw new Error(msg('插件格式无效：需导出 Cordis plugin'))
  const record = module as Record<string, unknown>
  if (record.default && typeof record.default === 'object') return record.default as Plugin
  if (record.plugin && typeof record.plugin === 'object') return record.plugin as Plugin
  if (typeof record.apply === 'function' && typeof record.name === 'string') return record as unknown as Plugin
  throw new Error(msg('插件格式无效：需导出 { name, inject?, apply }'))
}

type NamedObjectPlugin = Plugin.Object & { name: string }

function validatePlugin(plugin: Plugin): asserts plugin is NamedObjectPlugin {
  if (typeof plugin !== 'object' || typeof plugin.name !== 'string' || !plugin.name || typeof plugin.apply !== 'function') {
    throw new Error(msg('插件格式无效：需导出 { name, inject?, apply }'))
  }
}

function normalizeUrl(value: string): string {
  try {
    return new URL(value, window.location.href).toString()
  } catch {
    return value.trim()
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    runtimePlugins: RuntimePluginService
  }
}
