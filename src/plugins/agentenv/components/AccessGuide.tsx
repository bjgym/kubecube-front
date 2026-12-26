import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Alert, Input, Typography } from 'antd'
import { agentMcpEndpoint } from '@/domain/agent-onboarding'
import { AGENT_SESSIONS_PATH } from '@/plugins/agent/paths'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { AgentEnvTable } from './AgentEnvTable'
import type { AuditLog } from '../domain/types'

export function AccessGuide({ context }: { context: AgentEnvContext }) {
  const [auditOpen, showAudit] = useState(false)
  const [query, setQuery] = useState('')
  const logs = useQuery({
    queryKey: ['agentenv', 'audit-logs', context.currentUser],
    queryFn: ({ signal }) => context.api.listAuditLogs(200, { signal }),
    enabled: Boolean(auditOpen && context.platformAdmin),
  })
  return (
    <details>
      <summary>客户端地址、迁移与运维</summary>
      <p>
        凭据与地址必须匹配。旧资源组入口 /mcp/group 返回 410 时，先在<a href={AGENT_SESSIONS_PATH}>会话管理</a>
        检查授权，再替换客户端地址与会话令牌，连接验证后吊销旧凭据。
      </p>
      {[
        ['单环境 MCP Token', '/api/v1/agentenv/mcp'],
        ['跨环境网关 PAT', '/api/v1/agentenv/mcp/gateway'],
        ['资源会话', agentMcpEndpoint(window.location.origin)],
      ].map(([label, path]) => (
        <Typography.Paragraph key={label} copyable={{ text: new URL(path!, window.location.origin).href }}>
          {label} · {new URL(path!, window.location.origin).href}
        </Typography.Paragraph>
      ))}
      {(context.platformAdmin || context.tenantAdmin) && (
        <p>
          网关上游用于 MCP 服务转发。管理员使用 GET / POST /api/v1/agentenv/v1/mcp-gateway/upstreams，按 ID 使用 PUT /
          DELETE。租户管理员查询须带 ?tenant=租户名称，当前租户为 {context.scope.tenant || '未选择，请先选择租户'}
          。创建前核对作用域和上游地址，模型与工具源另行管理。
        </p>
      )}
      {context.platformAdmin && (
        <>
          <p>
            旧环境锚点迁移仅处理资源归属。平台管理员通过 POST /api/v1/agentenv/v1/admin/legacy-anchors/migrate
            发起，逐项核对迁移、跳过、绑定与失败结果。例如已手动解绑的环境应保持解绑。迁移不会代替令牌重建。
          </p>
          <p>普通设置按类别保存，开发工具源在独立页面按修订号管理。查询最近 200 条审计，可按操作人、时间、动作或实体标识筛选。</p>
          <Button
            onClick={() => {
              if (auditOpen) void logs.refetch()
              showAudit(true)
            }}
          >
            查看或刷新审计
          </Button>
          {auditOpen && (
            <>
              <Input allowClear value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入操作人、日期、动作或实体 ID" />
              {logs.error && <Alert type="error" title={errorMessage(logs.error)} />}
              <AgentEnvTable<AuditLog>
                loading={logs.isLoading}
                rowKey="id"
                dataSource={logs.data?.items?.filter((row) => [row.actor, row.action, row.entity, row.at].join(' ').includes(query.trim()))}
                columns={[
                  { title: '时间', dataIndex: 'at' },
                  { title: '操作人', dataIndex: 'actor' },
                  { title: '动作', dataIndex: 'action' },
                  { title: '实体', dataIndex: 'entity' },
                ]}
              />
            </>
          )}
        </>
      )}
    </details>
  )
}

export function MaskedPrivateKey({ id, value = '', onChange }: { id?: string; value?: string; onChange?: (value: string) => void }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!show) return
    const timer = window.setTimeout(() => setShow(false), 10000)
    return () => window.clearTimeout(timer)
  }, [show])
  return (
    <div className="relative">
      <Input.TextArea
        id={id}
        value={value}
        rows={6}
        spellCheck={false}
        autoComplete="off"
        style={show ? undefined : { color: 'transparent', caretColor: 'currentColor', textShadow: 'none', userSelect: 'none' }}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {!show && <div className="pointer-events-none absolute left-3 top-3">{value ? '•••••••• 已遮盖' : '粘贴多行私钥，默认遮盖'}</div>}
      <Button type="link" onClick={() => setShow(!show)}>
        {show ? '立即遮盖' : '显示 10 秒'}
      </Button>
    </div>
  )
}
