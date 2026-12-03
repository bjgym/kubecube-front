import { Context, Service } from '@deepseek-ai/cordis'

export type ThemeMode = 'light' | 'dark' | 'system'

const STORE_KEY = 'kubecube-cordis.theme'

function readMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  } catch {
    // Storage is optional.
  }
  return 'light'
}

export class ThemeService extends Service {
  static readonly provide = 'theme'

  private modeValue: ThemeMode
  private readonly media: MediaQueryList | null
  private readonly listeners = new Set<() => void>()

  constructor(ctx: Context) {
    super(ctx, 'theme')
    this.media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    this.modeValue = readMode()
    this.applyDom()
    const onChange = () => {
      if (this.modeValue !== 'system') return
      this.applyDom()
      this.notify()
    }
    this.media?.addEventListener('change', onChange)
    ctx.effect(() => () => this.media?.removeEventListener('change', onChange))
  }

  get mode(): ThemeMode {
    return this.modeValue
  }

  get isDark(): boolean {
    if (this.modeValue === 'dark') return true
    if (this.modeValue === 'light') return false
    return this.media?.matches ?? false
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setMode(next: ThemeMode): void {
    if (next === this.modeValue) return
    this.modeValue = next
    try {
      localStorage.setItem(STORE_KEY, next)
    } catch {
      // The in-memory value still applies for this session.
    }
    this.applyDom()
    this.notify()
  }

  private applyDom(): void {
    document.documentElement.classList.toggle('dark', this.isDark)
    document.documentElement.style.colorScheme = this.isDark ? 'dark' : 'light'
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    theme: ThemeService
  }
}
