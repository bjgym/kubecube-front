import type { McpClientConfig } from '@/plugins/shared/McpOnboardingDialog'
import { mcpClientConfigs } from './mcp-client-configs'

export function agentMcpEndpoint(origin: string): string {
  return new URL('/mcp', origin).toString()
}

/** The group-scoped agent environment MCP endpoint the same session token can use. */
export function agentEnvironmentMcpEndpoint(origin: string): string {
  return new URL('/api/v1/agentenv/mcp/group', origin).toString()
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
 * Client files for a platform AgentSession token. When the group has a ready
 * agent environment the same token also opens the environment MCP entry, so
 * both servers are written into one config.
 */
export function agentMcpClientConfigs(endpoint: string, token: string, environmentEndpoint?: string): McpClientConfig[] {
  return mcpClientConfigs({
    endpoint,
    token,
    serverName: 'kubecube',
    envVar: 'KUBECUBE_MCP_TOKEN',
    ...(environmentEndpoint
      ? {
          additionalServers: [
            {
              endpoint: environmentEndpoint,
              serverName: 'kubecube-agentenv',
              envVar: 'KUBECUBE_MCP_TOKEN',
            },
          ],
        }
      : {}),
  })
}
