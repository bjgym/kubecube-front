import { msg } from '@/shell/i18n/messages'
import { createPlatformMcpTransport, type PlatformMcpTransport } from './transport'
import type {
  PlatformMcpCapabilityList,
  PlatformMcpCreatedGrant,
  PlatformMcpGrant,
  PlatformMcpGrantInput,
  PlatformMcpGrantList,
  PlatformMcpMe,
} from './types'

export type { PlatformMcpRequestConfig, PlatformMcpTransport } from './transport'

const base = '/api/v1/cube/platformmcp'

/**
 * The personal-centre grant API.
 *
 * It only manages platform MCP grants. Resource MCP session tokens, agent
 * sessions and resource groups are a different surface with a different
 * credential; none of those paths is reachable from this client.
 */
export class PlatformMcpApi {
  private readonly transport: PlatformMcpTransport

  constructor(transport: PlatformMcpTransport = createPlatformMcpTransport()) {
    this.transport = transport
  }

  async listGrants(signal?: AbortSignal): Promise<PlatformMcpGrantList> {
    const answer = await this.transport<PlatformMcpGrantList>({
      url: `${base}/grants`,
      method: 'GET',
      signal,
    })
    const items = Array.isArray(answer?.items) ? answer.items : []
    return { total: Number.isFinite(Number(answer?.total)) ? Number(answer.total) : items.length, items }
  }

  async createGrant(input: PlatformMcpGrantInput): Promise<PlatformMcpCreatedGrant> {
    const answer = await this.transport<PlatformMcpCreatedGrant>({
      url: `${base}/grants`,
      method: 'POST',
      data: input,
    })
    if (!answer || typeof answer.token !== 'string' || answer.token === '') {
      throw new Error(msg('平台 MCP 授权已创建，但响应缺少一次性令牌'))
    }
    return answer
  }

  async revokeGrant(id: string): Promise<PlatformMcpGrant> {
    const answer = await this.transport<{ grant: PlatformMcpGrant }>({
      url: `${base}/grants/${encodeURIComponent(id)}/revoke`,
      method: 'POST',
    })
    if (!answer?.grant) throw new Error(msg('平台 MCP 授权吊销响应缺少授权记录'))
    return answer.grant
  }

  async capabilities(signal?: AbortSignal): Promise<PlatformMcpCapabilityList> {
    const answer = await this.transport<PlatformMcpCapabilityList>({
      url: `${base}/capabilities`,
      method: 'GET',
      signal,
    })
    const items = Array.isArray(answer?.items) ? answer.items : []
    return { total: Number.isFinite(Number(answer?.total)) ? Number(answer.total) : items.length, items }
  }

  async me(signal?: AbortSignal): Promise<PlatformMcpMe> {
    const answer = await this.transport<PlatformMcpMe>({
      url: `${base}/me`,
      method: 'GET',
      signal,
    })
    return { user: typeof answer?.user === 'string' ? answer.user : '' }
  }
}
