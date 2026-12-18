import type { McpClientConfig } from '@/plugins/shared/McpOnboardingDialog'

export interface AdditionalMcpServer {
  endpoint: string
  serverName: string
  envVar: string
  /** Defaults to the token the primary server uses. */
  token?: string
}

export function absoluteMcpEndpoint(endpoint: string, origin: string): string {
  return new URL(endpoint, origin).toString()
}

/** One config generator shared by platform sessions and AgentEnv credentials. */
export function mcpClientConfigs({
  endpoint,
  token,
  serverName,
  envVar,
  additionalServers = [],
}: {
  endpoint: string
  token: string
  serverName: string
  envVar: string
  additionalServers?: AdditionalMcpServer[]
}): McpClientConfig[] {
  const servers = [
    { endpoint, token, serverName, envVar },
    ...additionalServers.map((server) => ({ ...server, token: server.token ?? token })),
  ]
  const jsonServers = Object.fromEntries(
    servers.map((server) => [
      server.serverName,
      {
        type: 'http',
        url: server.endpoint,
        headers: { Authorization: `Bearer ${server.token}` },
      },
    ]),
  )
  const codexSections = servers
    .map(
      (server) =>
        `[mcp_servers.${server.serverName}]\nurl = ${JSON.stringify(server.endpoint)}\nbearer_token_env_var = "${server.envVar}"\n`,
    )
    .join('\n')
  const exportsByVar = new Map<string, string>()
  for (const server of servers) {
    if (!exportsByVar.has(server.envVar)) exportsByVar.set(server.envVar, server.token)
  }
  const setup = [...exportsByVar].map(([name, value]) => `export ${name}='${value}'`).join('\n')
  const curl = (target: string, value: string) =>
    `curl --fail-with-body -sS -X POST "${target}" \\\n  -H "Authorization: Bearer ${value}" \\\n  -H "Content-Type: application/json" \\\n  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"kubecube-console","version":"1"}}}'`
  const curlDescription = '在信任该 endpoint 证书的终端执行，用于验证网络和令牌。'

  return [
    {
      key: 'claude',
      label: 'Claude Code',
      value: JSON.stringify({ mcpServers: jsonServers }, null, 2),
      description: '保存或合并为 .mcp.json；该文件包含令牌，不要提交到代码仓库。',
    },
    {
      key: 'cursor',
      label: 'Cursor',
      value: JSON.stringify({ mcpServers: jsonServers }, null, 2),
      description: '合并到 ~/.cursor/mcp.json 或项目的 .cursor/mcp.json。',
    },
    {
      key: 'codex',
      label: 'Codex',
      value: codexSections,
      setup,
      description: '先在启动 Codex 的终端执行上面的环境变量命令，再合并配置到 ~/.codex/config.toml。',
    },
    {
      key: 'curl',
      label: '连接测试',
      value: curl(endpoint, token),
      description: curlDescription,
    },
    ...additionalServers.map((server) => ({
      key: `curl-${server.serverName}`,
      label: `连接测试（${server.serverName}）`,
      value: curl(server.endpoint, server.token ?? token),
      description: curlDescription,
    })),
  ]
}
