import { Context, Service } from '@deepseek-ai/cordis'

export type AssistantPageContextProvider = () => Record<string, unknown> | undefined

export interface AssistantContextSnapshot {
  generated_at: string
  page: Record<string, unknown>
}

/**
 * Page- and plugin-registered structured context for the KubeCube Assistant.
 * The server derives identity from the verified caller credential and treats
 * this page snapshot as untrusted UI data; providers must still avoid secrets.
 */
export class AssistantContextService extends Service {
  static readonly provide = 'assistantContext'

  private readonly providers = new Map<string, AssistantPageContextProvider>()

  constructor(ctx: Context) {
    super(ctx, 'assistantContext')
  }

  register(id: string, provider: AssistantPageContextProvider): () => void {
    this.providers.set(id, provider)
    return () => {
      if (this.providers.get(id) === provider) this.providers.delete(id)
    }
  }

  collect(): AssistantContextSnapshot {
    const router = this.ctx.root.router
    const path = router?.path ?? window.location.pathname
    const search = router?.search ?? window.location.search
    const resolved = router?.resolve(path)
    const page: Record<string, unknown> = {
      path,
      query: search.replace(/^\?/, ''),
      route: resolved?.id ?? '',
      params: resolved?.params ?? {},
    }
    for (const provider of this.providers.values()) {
      try {
        const extra = provider()
        if (extra && typeof extra === 'object') Object.assign(page, extra)
      } catch {
        // A broken context provider must never prevent opening the assistant.
      }
    }
    return { generated_at: new Date().toISOString(), page }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    assistantContext: AssistantContextService
  }
}
