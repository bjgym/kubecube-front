import { useMessage } from '@/shell/i18n/messages'
import { useState, useEffect } from 'react'
import { Button, Input, Typography } from 'antd'
import { agentMcpEndpoint } from '@/domain/agent-onboarding'
import { AGENT_SESSIONS_PATH } from '@/plugins/agent/paths'
import type { AgentEnvContext } from '../domain/context'
import { AuditHistory } from './AuditHistory'

export function AccessGuide({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  return (
    <details>
      <summary>{msg('客户端地址、迁移与运维')}</summary>
      <p>
        {msg('凭据与地址必须匹配。旧资源组入口 /mcp/group 返回 410 时，先在')} <a href={AGENT_SESSIONS_PATH}>{msg('会话管理')}</a>{' '}
        {msg('检查授权，再替换客户端地址与会话令牌，连接验证后吊销旧凭据。')}
      </p>
      {[
        [msg('单环境 MCP Token'), '/api/v1/agentenv/mcp'],
        [msg('跨环境网关 PAT'), '/api/v1/agentenv/mcp/gateway'],
        [msg('资源会话'), agentMcpEndpoint(window.location.origin)],
      ].map(([label, path]) => (
        <Typography.Paragraph key={label} copyable={{ text: new URL(path!, window.location.origin).href }}>
          {label} · {new URL(path!, window.location.origin).href}
        </Typography.Paragraph>
      ))}
      {(context.platformAdmin || context.tenantAdmin) && (
        <p>
          {msg(
            '网关上游用于 MCP 服务转发。管理员使用 GET / POST /api/v1/agentenv/v1/mcp-gateway/upstreams，按 ID 使用 PUT / DELETE。租户管理员查询须带 ?tenant=租户名称，当前租户为',
          )}{' '}
          {context.scope.tenant || msg('未选择，请先选择租户')}
          {msg('。创建前核对作用域和上游地址，模型与工具源另行管理。')}
        </p>
      )}
      {context.platformAdmin && (
        <>
          <p>
            {msg(
              '旧环境锚点迁移仅处理资源归属。平台管理员通过 POST /api/v1/agentenv/v1/admin/legacy-anchors/migrate 发起，逐项核对迁移、跳过、绑定与失败结果。例如已手动解绑的环境应保持解绑。迁移不会代替令牌重建。',
            )}
          </p>
          <p>{msg('普通设置可按 settings/类别 检索，开发工具源按配置修订号管理，审计实体为 settings/tool-source。')}</p>
          <AuditHistory context={context} />
        </>
      )}
    </details>
  )
}

export function MaskedPrivateKey({ id, value = '', onChange }: { id?: string; value?: string; onChange?: (value: string) => void }) {
  const msg = useMessage()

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
      {!show && (
        <div className="pointer-events-none absolute left-3 top-3">{value ? msg('•••••••• 已遮盖') : msg('粘贴多行私钥，默认遮盖')}</div>
      )}
      <Button type="link" onClick={() => setShow(!show)}>
        {show ? msg('立即遮盖') : msg('显示 10 秒')}
      </Button>
    </div>
  )
}
