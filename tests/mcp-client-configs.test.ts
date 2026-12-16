import { describe, expect, it } from 'vitest'
import { absoluteMcpEndpoint, mcpClientConfigs } from '@/domain/mcp-client-configs'

describe('shared MCP client configuration', () => {
  it('resolves relative backend endpoints against the console origin', () => {
    expect(absoluteMcpEndpoint('/api/v1/agentenv/mcp/gateway', 'https://console.example.com/path')).toBe(
      'https://console.example.com/api/v1/agentenv/mcp/gateway',
    )
  })

  it('uses the requested server and environment variable names', () => {
    const configs = mcpClientConfigs({
      endpoint: 'https://console.example.com/mcp',
      token: 'secret',
      serverName: 'agentenv-env-1',
      envVar: 'AGENTENV_MCP_TOKEN',
    })
    expect(configs[0]?.value).toContain('agentenv-env-1')
    expect(configs.find((entry) => entry.key === 'codex')?.setup).toBe("export AGENTENV_MCP_TOKEN='secret'")
  })
})
