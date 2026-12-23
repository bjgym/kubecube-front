import { describe, expect, it } from 'vitest'
import { PlatformMcpApi } from './api'
import type { PlatformMcpRequestConfig, PlatformMcpTransport } from './transport'

function recordingTransport(responses: unknown[]): { transport: PlatformMcpTransport; calls: PlatformMcpRequestConfig[] } {
  const calls: PlatformMcpRequestConfig[] = []
  const transport: PlatformMcpTransport = async <T>(config: PlatformMcpRequestConfig): Promise<T> => {
    calls.push(config)
    if (!responses.length) throw new Error('unexpected request')
    return responses.shift() as T
  }
  return { transport, calls }
}

const grant = {
  id: 'g1',
  owner: 'alice',
  client: 'vscode',
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-01-02T00:00:00Z',
  revoked: false,
}

describe('platform grant API', () => {
  it('manages only the personal-centre platform grants', async () => {
    const { transport, calls } = recordingTransport([
      { items: [grant], total: 1 },
      { grant: { ...grant, id: 'g2' }, token: 'kcpmcp_g2.secret' },
      { grant: { ...grant, revoked: true, revokedAt: '2026-01-01T01:00:00Z' } },
      {
        items: [
          {
            name: 'list_clusters',
            description: 'List clusters',
            readOnly: true,
            assistantOnly: false,
            grantable: true,
          },
        ],
        total: 1,
      },
      { user: 'alice' },
    ])
    const api = new PlatformMcpApi(transport)

    const listed = await api.listGrants()
    const created = await api.createGrant({ client: 'vscode', tools: ['list_clusters'], expiresInSeconds: 3600 })
    const revoked = await api.revokeGrant('g1')
    const capabilities = await api.capabilities()
    const me = await api.me()

    expect(listed.items).toHaveLength(1)
    expect(created.token).toBe('kcpmcp_g2.secret')
    expect(revoked.revoked).toBe(true)
    expect(capabilities.items[0].grantable).toBe(true)
    expect(me.user).toBe('alice')
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/v1/cube/platformmcp/grants',
      'POST /api/v1/cube/platformmcp/grants',
      'POST /api/v1/cube/platformmcp/grants/g1/revoke',
      'GET /api/v1/cube/platformmcp/capabilities',
      'GET /api/v1/cube/platformmcp/me',
    ])
    expect(calls.every((call) => !String(call.url).startsWith('/mcp'))).toBe(true)
    expect(calls.every((call) => !String(call.url).includes('agentsessions'))).toBe(true)
  })
})
