import { describe, expect, it } from 'vitest'
import { agentEnvironmentMcpEndpoint, agentMcpClientConfigs, agentMcpEndpoint } from '@/domain/agent-onboarding'

describe('agent MCP onboarding', () => {
  it('builds an absolute same-origin endpoint', () => {
    expect(agentMcpEndpoint('https://console.example.com/some/path')).toBe('https://console.example.com/mcp')
  })

  it('produces client configurations with the same endpoint and token', () => {
    const endpoint = 'https://console.example.com/mcp'
    const token = 'session-token'
    const configs = agentMcpClientConfigs(endpoint, token)
    for (const key of ['claude', 'cursor']) {
      const config = configs.find((entry) => entry.key === key)
      const parsed = JSON.parse(config?.value || '{}')
      expect(parsed.mcpServers.kubecube.url).toBe(endpoint)
      expect(parsed.mcpServers.kubecube.headers.Authorization).toBe(`Bearer ${token}`)
    }
    const codex = configs.find((entry) => entry.key === 'codex')
    expect(codex?.value).toContain(endpoint)
    expect(codex?.value).toContain('bearer_token_env_var = "KUBECUBE_MCP_TOKEN"')
    expect(codex?.setup).toContain(token)
    expect(configs.find((entry) => entry.key === 'curl')?.value).toContain(endpoint)
  })

  it('builds the same-origin agent environment endpoint', () => {
    expect(agentEnvironmentMcpEndpoint('https://console.example.com/some/path')).toBe(
      'https://console.example.com/api/v1/agentenv/mcp/group',
    )
  })

  it('adds the environment server to every client config when the group has a ready environment', () => {
    const endpoint = 'https://console.example.com/mcp'
    const environmentEndpoint = 'https://console.example.com/api/v1/agentenv/mcp/group'
    const token = 'session-token'
    const configs = agentMcpClientConfigs(endpoint, token, environmentEndpoint)
    for (const key of ['claude', 'cursor']) {
      const parsed = JSON.parse(configs.find((entry) => entry.key === key)?.value || '{}')
      expect(parsed.mcpServers.kubecube.url).toBe(endpoint)
      expect(parsed.mcpServers['kubecube-agentenv'].url).toBe(environmentEndpoint)
      expect(parsed.mcpServers['kubecube-agentenv'].headers.Authorization).toBe(`Bearer ${token}`)
    }
    const codex = configs.find((entry) => entry.key === 'codex')
    expect(codex?.value).toContain('[mcp_servers.kubecube]')
    expect(codex?.value).toContain('[mcp_servers.kubecube-agentenv]')
    expect(codex?.value).toContain(environmentEndpoint)
    expect(codex?.setup).toBe(`export KUBECUBE_MCP_TOKEN='${token}'`)
    expect(configs.some((entry) => entry.key === 'curl-kubecube-agentenv')).toBe(true)
    expect(configs.find((entry) => entry.key === 'curl-kubecube-agentenv')?.value).toContain(environmentEndpoint)
  })
})
