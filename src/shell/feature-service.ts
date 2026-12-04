import { Context, Service } from '@deepseek-ai/cordis'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { authApi } from '@/api/auth'
import { auditApi } from '@/api/observability'
import type { FeatureAccess } from '@/config/policy'

export interface FeatureState {
  features: FeatureAccess
  auditEnabled: boolean
  loaded: boolean
  loading: boolean
  error: string | null
}

const EMPTY_FEATURES: FeatureAccess = Object.freeze({
  monitoring: false,
  logseer: false,
  audit: false,
  netmgmt: false,
  agentenv: false,
  mcp: false,
})

export class FeatureService extends Service {
  static readonly provide = 'features'

  private state: FeatureState = Object.freeze({
    features: EMPTY_FEATURES,
    auditEnabled: false,
    loaded: false,
    loading: false,
    error: null,
  })
  private readonly listeners = new Set<() => void>()
  private loadPromise: Promise<void> | null = null

  constructor(ctx: Context) {
    super(ctx, 'features')
  }

  get monitoring(): boolean {
    return this.state.features.monitoring
  }

  get logseer(): boolean {
    return this.state.features.logseer
  }

  get audit(): boolean {
    return this.state.features.audit
  }

  get netmgmt(): boolean {
    return this.state.features.netmgmt
  }

  get agentenv(): boolean {
    return this.state.features.agentenv
  }

  get mcp(): boolean {
    return this.state.features.mcp
  }

  get auditEnabled(): boolean {
    return this.state.auditEnabled
  }

  get loaded(): boolean {
    return this.state.loaded
  }

  list(): FeatureState {
    return this.state
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  initialize(): Promise<void> {
    return this.load()
  }

  load(): Promise<void> {
    if (this.loadPromise) return this.loadPromise
    this.loadPromise = this.runLoad()
    return this.loadPromise
  }

  reset(): void {
    this.state = Object.freeze({
      features: EMPTY_FEATURES,
      auditEnabled: false,
      loaded: false,
      loading: false,
      error: null,
    })
    this.loadPromise = null
    this.notify()
  }

  private async runLoad(): Promise<void> {
    this.update({ loading: true, error: null })
    let raw: Record<string, string> | null
    try {
      raw = await authApi.features()
    } catch (error) {
      this.update({
        features: EMPTY_FEATURES,
        auditEnabled: false,
        loaded: true,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      })
      this.loadPromise = null
      return
    }

    const features: FeatureAccess = {
      monitoring: enabled(raw?.['kubecube-monitoring']),
      logseer: enabled(raw?.logseer),
      audit: enabled(raw?.audit),
      netmgmt: enabled(raw?.netmgmt),
      agentenv: enabled(raw?.agentenv),
      mcp: enabled(raw?.mcp),
    }
    let auditEnabled = false
    if (features.audit) {
      try {
        auditEnabled = await auditApi.enabled()
      } catch {
        auditEnabled = false
      }
    }
    this.update({ features, auditEnabled, loaded: true, loading: false, error: null })
    this.loadPromise = null
  }

  private update(patch: Partial<FeatureState>): void {
    this.state = Object.freeze({ ...this.state, ...patch })
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const FeatureContext = createContext<FeatureService | null>(null)

export function useFeatureState(): FeatureState {
  const service = useContext(FeatureContext)
  if (!service) throw new Error('useFeatureState must be used inside FeatureContext.Provider')
  return useSyncExternalStore(
    (listener) => service.subscribe(listener),
    () => service.list(),
  )
}

function enabled(value: string | undefined): boolean {
  return value === 'enabled' || value === 'true'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    features: FeatureService
  }
}
