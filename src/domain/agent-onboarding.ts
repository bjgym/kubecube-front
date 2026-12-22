import type { McpClientConfig } from '@/plugins/shared/McpOnboardingDialog'
import { mcpClientConfigs } from './mcp-client-configs'

export function agentMcpEndpoint(origin: string): string {
  return new URL('/mcp', origin).toString()
}

/** The group-scoped agent environment MCP endpoint the same session token can use. */
/**
 * Client files for a platform AgentSession token.
 */
export function agentMcpClientConfigs(endpoint: string, token: string): McpClientConfig[] {
  return mcpClientConfigs({
    endpoint,
    token,
    serverName: 'kubecube',
    envVar: 'KUBECUBE_MCP_TOKEN',
  })
}
