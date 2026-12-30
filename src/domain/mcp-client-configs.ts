import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { stringify } from 'yaml'
import { msg } from '@/shell/i18n/messages'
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

// dsh limits tool namespaces to 32 characters. Keep long environment IDs distinct.
function dshServerName(name: string): string {
  if (/^[A-Za-z0-9_-]{1,32}$/.test(name)) return name
  const prefix = name.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 19)
  return `${prefix}-${bytesToHex(sha256(name)).slice(0, 12)}`
}

export function dshMcpPatch(servers: { serverName: string; endpoint: string; token: string }[]): string {
  const insert = servers.map((server) => {
    const serverName = dshServerName(server.serverName)
    return {
      id: `mcp-${serverName}`,
      name: '@deepseek-ai/dsh-mcp-client',
      config: {
        serverName,
        transport: 'streamable-http',
        url: server.endpoint,
        headers: { Authorization: `Bearer ${server.token}` },
      },
    }
  })
  return '# ~/.dsh/cordis.patch.yml\n' + stringify([{ insert }], { lineWidth: 0 })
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
  const psQuote = (value: string) => "'" + value.replaceAll("'", "''") + "'"
  const powerShellSetup = [...exportsByVar].map(([key, value]) => '$env:' + key + ' = ' + psQuote(value)).join('\n')
  const powerShellTest = (url: string, value: string) =>
    'Invoke-RestMethod -Method Post -Uri ' +
    psQuote(url) +
    ' -Headers @{Authorization = ' +
    psQuote('Bearer ' + value) +
    '} -ContentType application/json -Body ' +
    psQuote(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'kubecube-console', version: '1' } },
      }),
    )
  const curlDescription = msg(
    '成功将返回 JSON-RPC result、protocolVersion 和 serverInfo。遇到 401，请检查令牌是否已过期或撤销，重新签发后同步更新客户端配置与启动终端的环境变量。',
  )

  return [
    {
      key: 'dsh',
      label: 'dsh',
      value: dshMcpPatch(servers),
      description: msg('合并到 ~/.dsh/cordis.patch.yml，已有同名客户端时请替换原配置。配置含令牌，请勿提交到代码仓库。'),
    },
    {
      key: 'claude',
      label: 'Claude Code',
      value: JSON.stringify({ mcpServers: jsonServers }, null, 2),
      description: msg('保存或合并为 .mcp.json；该文件包含令牌，不要提交到代码仓库。'),
    },
    {
      key: 'cursor',
      label: 'Cursor',
      value: JSON.stringify({ mcpServers: jsonServers }, null, 2),
      description: msg('合并到 ~/.cursor/mcp.json 或项目的 .cursor/mcp.json。'),
    },
    {
      key: 'codex',
      label: 'Codex',
      value: codexSections,
      setup,
      powerShellSetup,
      description: msg('先在启动 Codex 的终端执行上面的环境变量命令，再合并配置到 ~/.codex/config.toml。'),
    },
    {
      key: 'curl',
      label: msg('连接测试'),
      value: curl(endpoint, token),
      powerShellValue: powerShellTest(endpoint, token),
      description: curlDescription,
    },
    ...additionalServers.map((server) => ({
      key: `curl-${server.serverName}`,
      label: msg('连接测试（{{0}}）', server.serverName),
      value: curl(server.endpoint, server.token ?? token),
      powerShellValue: powerShellTest(server.endpoint, server.token ?? token),
      description: curlDescription,
    })),
  ]
}
