import { describe, expect, it } from 'vitest'
import { agentMcpClientConfigs, agentMcpEndpoint } from '@/domain/agent-onboarding'

describe('agent MCP onboarding', () => {
  it('builds an absolute same-origin endpoint', () => {
    expect(agentMcpEndpoint('https://console.example.com/some/path')).toBe('https://console.example.com/mcp')
  })

  it('produces client configurations with one endpoint and token', () => {
    const endpoint = 'https://console.example.com/mcp'
    const token = 'session-token'
    const configs = agentMcpClientConfigs(endpoint, token)
    for (const key of ['claude', 'cursor']) {
      const config = configs.find((entry) => entry.key === key)
      const parsed = JSON.parse(config?.value || '{}')
      expect(parsed.mcpServers.kubecube.url).toBe(endpoint)
      expect(parsed.mcpServers.kubecube.headers.Authorization).toBe(`Bearer ${token}`)
      expect(parsed.mcpServers['kubecube-agentenv']).toBeUndefined()
    }
    const codex = configs.find((entry) => entry.key === 'codex')
    expect(codex?.value).toContain(endpoint)
    expect(codex?.value).toContain('bearer_token_env_var = "KUBECUBE_MCP_TOKEN"')
    expect(codex?.value).not.toContain('kubecube-agentenv')
    expect(codex?.setup).toContain(token)
    expect(configs.find((entry) => entry.key === 'curl')?.value).toContain(endpoint)
    expect(configs.some((entry) => entry.key === 'curl-kubecube-agentenv')).toBe(false)
    expect(configs.map((entry) => `${entry.value}\n${entry.setup ?? ''}`).join('\n')).not.toContain('/api/v1/agentenv/mcp/group')
  })
})
