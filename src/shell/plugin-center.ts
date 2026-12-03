import { Context, Service } from '@deepseek-ai/cordis'

export interface RemotePlugin {
  name: string
  filename: string
  size: number
  uploadedAt: string
}

export class PluginCenterService extends Service {
  static readonly provide = 'pluginCenter'

  private readonly baseUrl = '/plugin-center'

  constructor(ctx: Context) {
    super(ctx, 'pluginCenter')
  }

  async list(): Promise<RemotePlugin[]> {
    const response = await fetch(`${this.baseUrl}/api/plugins`)
    if (!response.ok) throw new Error(`插件中心请求失败: ${response.status}`)
    const data = (await response.json()) as { plugins?: RemotePlugin[] }
    return data.plugins ?? []
  }

  async install(name: string): Promise<void> {
    const url = `${this.baseUrl}/api/plugins/${encodeURIComponent(name)}`
    await this.ctx.root.runtimePlugins.install(url)
  }

  async upload(file: File): Promise<RemotePlugin> {
    const form = new FormData()
    form.append('file', file)
    const response = await fetch(`${this.baseUrl}/api/plugins`, { method: 'POST', body: form })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error || `上传失败: ${response.status}`)
    }
    const data = (await response.json()) as { plugin: RemotePlugin }
    return data.plugin
  }

  async remove(name: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/plugins/${encodeURIComponent(name)}`, { method: 'DELETE' })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error || `删除失败: ${response.status}`)
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    pluginCenter: PluginCenterService
  }
}
