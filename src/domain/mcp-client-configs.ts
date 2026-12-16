import type { McpClientConfig } from '@/plugins/shared/McpOnboardingDialog'

export function absoluteMcpEndpoint(endpoint: string, origin: string): string {
  return new URL(endpoint, origin).toString()
}

/** One config generator shared by platform sessions and AgentEnv credentials. */
export function mcpClientConfigs({
  endpoint,
  token,
  serverName,
  envVar,
}: {
  endpoint: string
  token: string
  serverName: string
  envVar: string
}): McpClientConfig[] {
  const server = {
    type: 'http',
    url: endpoint,
    headers: { Authorization: `Bearer ${token}` },
  }
  return [
    {
      key: 'claude',
      label: 'Claude Code',
      value: JSON.stringify({ mcpServers: { [serverName]: server } }, null, 2),
      description: '保存或合并为 .mcp.json；该文件包含令牌，不要提交到代码仓库。',
    },
    {
      key: 'cursor',
      label: 'Cursor',
      value: JSON.stringify({ mcpServers: { [serverName]: server } }, null, 2),
      description: '合并到 ~/.cursor/mcp.json 或项目的 .cursor/mcp.json。',
    },
    {
      key: 'codex',
      label: 'Codex',
      value: `[mcp_servers.${serverName}]\nurl = ${JSON.stringify(endpoint)}\nbearer_token_env_var = "${envVar}"\n`,
      setup: `export ${envVar}='${token}'`,
      description: '先在启动 Codex 的终端执行上面的环境变量命令，再合并配置到 ~/.codex/config.toml。',
    },
    {
      key: 'curl',
      label: '连接测试',
      value: `curl --fail-with-body -sS -X POST "${endpoint}" \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"kubecube-console","version":"1"}}}'`,
      description: '在信任该 endpoint 证书的终端执行，用于验证网络和令牌。',
    },
  ]
}
