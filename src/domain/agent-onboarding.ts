import type { McpClientConfig } from '@/plugins/shared/McpOnboardingDialog'
import { mcpClientConfigs } from './mcp-client-configs'

export function agentMcpEndpoint(origin: string): string {
  return new URL('/mcp', origin).toString()
}

/**
 * Client files for one resource MCP session token.
 *
 * The unified `/mcp` endpoint is the only external entry: environment, Helm
 * and Kubernetes tools are discovered from the session itself, so no second
 * environment endpoint or credential is written into the client config.
 */
export function agentResourceMcpClientConfigs(endpoint: string, token: string): McpClientConfig[] {
  return mcpClientConfigs({
    endpoint,
    token,
    serverName: 'kubecube',
    envVar: 'KUBECUBE_MCP_TOKEN',
  })
}

/**
 * Client files for a platform AgentSession token. The environment capability
 * is exposed by the same unified `/mcp` endpoint, so only that endpoint and
 * the session token are written into the config.
 */
export function agentMcpClientConfigs(endpoint: string, token: string): McpClientConfig[] {
  return mcpClientConfigs({
    endpoint,
    token,
    serverName: 'kubecube',
    envVar: 'KUBECUBE_MCP_TOKEN',
  })
}
