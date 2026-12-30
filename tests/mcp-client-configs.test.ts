import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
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
    expect(configs.find((row) => row.key === 'codex')?.powerShellSetup).toBe("$env:AGENTENV_MCP_TOKEN = 'secret'")
    expect(configs.find((row) => row.key === 'curl')?.powerShellValue).toContain('Invoke-RestMethod')
    expect(configs.find((row) => row.key === 'curl')?.powerShellValue).toContain('"method":"initialize"')
    expect(configs[0]?.value).toContain('agentenv-env-1')
    expect(configs.find((entry) => entry.key === 'codex')?.setup).toBe("export AGENTENV_MCP_TOKEN='secret'")
  })

  it('opens with a dsh patch that inserts each HTTP client with its own credentials', () => {
    const platform = { endpoint: 'https://console.example.com/mcp/platform', serverName: 'kubecube-platform', envVar: 'PLATFORM_TOKEN' }
    const gateway = { endpoint: 'https://console.example.com/mcp/gateway', serverName: 'agentenv', envVar: 'GATEWAY_TOKEN' }
    const [dsh] = mcpClientConfigs({
      ...platform,
      token: 'platform-token',
      additionalServers: [{ ...gateway, token: 'token: "test" # value' }],
    })
    expect(dsh?.key).toBe('dsh')
    expect(dsh?.description).toContain('~/.dsh/cordis.patch.yml')
    expect(parse(dsh!.value)).toEqual([
      {
        insert: [
          {
            id: 'mcp-kubecube-platform',
            name: '@deepseek-ai/dsh-mcp-client',
            config: {
              serverName: 'kubecube-platform',
              transport: 'streamable-http',
              url: platform.endpoint,
              headers: { Authorization: 'Bearer platform-token' },
            },
          },
          {
            id: 'mcp-agentenv',
            name: '@deepseek-ai/dsh-mcp-client',
            config: {
              serverName: 'agentenv',
              transport: 'streamable-http',
              url: gateway.endpoint,
              headers: { Authorization: 'Bearer token: "test" # value' },
            },
          },
        ],
      },
    ])
  })

  it('keeps long environment names valid and distinct in dsh', () => {
    const server = { endpoint: 'https://console.example.com/mcp', envVar: 'TOKEN' }
    const prefix = 'agentenv-12345678-1234-1234-1234-12345678901'
    const [dsh] = mcpClientConfigs({
      ...server,
      serverName: prefix + 'a',
      token: 'same-token',
      additionalServers: [{ ...server, serverName: prefix + 'b' }],
    })
    const [{ insert }] = parse(dsh!.value)
    expect(insert[0].config.serverName).not.toBe(insert[1].config.serverName)
    for (const row of insert) {
      expect(row.config.serverName).toMatch(/^[A-Za-z0-9_-]{1,32}$/)
      expect(row.config.headers.Authorization).toBe('Bearer same-token')
    }
  })
})
