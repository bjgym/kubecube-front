import { Context, Service } from '@deepseek-ai/cordis'

export type ActionHandler = (payload?: unknown) => unknown | Promise<unknown>

export class ActionsService extends Service {
  static readonly provide = 'actions'

  private readonly handlers = new Map<string, ActionHandler>()

  constructor(ctx: Context) {
    super(ctx, 'actions')
  }

  register(id: string, fn: ActionHandler): () => void {
    this.handlers.set(id, fn)
    const dispose = this.ctx.effect(() => () => {
      if (this.handlers.get(id) === fn) this.handlers.delete(id)
    })
    return () => {
      void dispose()
    }
  }

  has(id: string): boolean {
    return this.handlers.has(id)
  }

  async invoke<T = unknown>(id: string, payload?: unknown): Promise<T> {
    const handler = this.handlers.get(id)
    if (!handler) throw new Error(`[actions] handler not found: ${id}`)
    return (await handler(payload)) as T
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    actions: ActionsService
  }
}
