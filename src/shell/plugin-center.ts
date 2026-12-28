import { msg } from '@/shell/i18n/messages'
import { Context, Service } from '@deepseek-ai/cordis'

export interface RemotePlugin {
  name: string
  filename: string
  size: number
  uploadedAt: string
}

export class PluginCenterUnavailableError extends Error {
  constructor(message = msg('当前部署未提供插件中心')) {
    super(message)
    this.name = 'PluginCenterUnavailableError'
  }
}

function hasJsonBody(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').includes('application/json')
}

async function readJson(response: Response): Promise<unknown> {
  // A static host answers an unknown path with the SPA index.html. Parsing that
  // as JSON only yields "Unexpected token '<'", which hides the real cause: no
  // Plugin Center is deployed behind this origin.
  if (!hasJsonBody(response)) throw new PluginCenterUnavailableError()
  try {
    return await response.json()
  } catch {
    throw new PluginCenterUnavailableError(msg('插件中心返回了无法解析的响应'))
  }
}

async function request(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init)
  } catch {
    throw new PluginCenterUnavailableError(msg('无法连接插件中心'))
  }
}

export class PluginCenterService extends Service {
  static readonly provide = 'pluginCenter'

  private readonly baseUrl = '/plugin-center'

  constructor(ctx: Context) {
    super(ctx, 'pluginCenter')
  }

  async list(): Promise<RemotePlugin[]> {
    const response = await request(`${this.baseUrl}/api/plugins`)
    if (!response.ok) throw new Error(msg('插件中心请求失败: {{0}}', response.status))
    const data = (await readJson(response)) as { plugins?: RemotePlugin[] }
    return data.plugins ?? []
  }

  async install(name: string): Promise<void> {
    const url = `${this.baseUrl}/api/plugins/${encodeURIComponent(name)}`
    await this.ctx.root.runtimePlugins.install(url)
  }

  async upload(file: File): Promise<RemotePlugin> {
    const form = new FormData()
    form.append('file', file)
    const response = await request(`${this.baseUrl}/api/plugins`, { method: 'POST', body: form })
    if (!response.ok) {
      const data = (hasJsonBody(response) ? await response.json().catch(() => ({})) : {}) as { error?: string }
      throw new Error(data.error || msg('上传失败: {{0}}', response.status))
    }
    const data = (await readJson(response)) as { plugin: RemotePlugin }
    return data.plugin
  }

  async remove(name: string): Promise<void> {
    const response = await request(`${this.baseUrl}/api/plugins/${encodeURIComponent(name)}`, { method: 'DELETE' })
    if (!response.ok) {
      const data = (hasJsonBody(response) ? await response.json().catch(() => ({})) : {}) as { error?: string }
      throw new Error(data.error || msg('删除失败: {{0}}', response.status))
    }
    await readJson(response)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    pluginCenter: PluginCenterService
  }
}
