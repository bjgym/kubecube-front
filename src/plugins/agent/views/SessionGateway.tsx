import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Input, Segmented, Select, Typography } from 'antd'
import { GATEWAY_SCOPE_LABELS } from '@/domain/agent-session-unified'
import type { AgentEnvGateway } from '@/types/agent-session-unified'
import { readOnlyTool, toolLabel } from '../../agentenv/domain/access'

export function GatewaySummary({ gateway }: { gateway: AgentEnvGateway }) {
  const msg = useMessage()

  const changes = gateway.tools.filter((tool) => !readOnlyTool(tool))
  return (
    <div className="grid gap-2" data-test="session-gateway-summary">
      <Typography.Text strong>
        {msg('智能体环境网关 ·')} {GATEWAY_SCOPE_LABELS[gateway.scope]} {gateway.environmentID} · {gateway.tools.length} {msg('个工具')}
      </Typography.Text>
      <div className="break-all text-sm">{gateway.tools.join(msg('、'))}</div>
      <Alert
        showIcon
        type={changes.length ? 'warning' : 'info'}
        title={msg('环境 Shell、文件、浏览器等操作沿用会话审批规则；其他网关专属工具按白名单授权。每次调用仍会检查目标范围和访问权限。')}
        description={
          changes.length ? msg('以下工具可能修改或删除数据、执行命令或开放访问：') + changes.map(toolLabel).join(msg('、')) : undefined
        }
      />
    </div>
  )
}

export function SessionGateway({
  gateway,
  catalogue,
  loading,
  error,
  onRetry,
  canManage,
  locked = false,
  migration,
  onChange,
}: {
  gateway: AgentEnvGateway
  catalogue: string[]
  loading: boolean
  error?: string
  onRetry: () => void
  canManage: boolean
  /** Editing keeps the gateway delegation fixed; only session policy is editable. */
  locked?: boolean
  migration?: AgentEnvGateway
  onChange: (updated: AgentEnvGateway) => void
}) {
  const msg = useMessage()

  const lockedByMigration = Boolean(migration)
  const fixed = locked || lockedByMigration
  const choices = migration?.tools.length ? catalogue.filter((tool) => migration.tools.includes(tool)) : catalogue
  const options = (read: boolean) =>
    choices.filter((name) => readOnlyTool(name) === read).map((value) => ({ value, label: toolLabel(value) }))
  return (
    <div className="grid gap-3" data-test="wizard-gateway-config">
      <Typography.Text strong>{msg('网关使用场景')}</Typography.Text>
      <Segmented
        block
        value={gateway.scope}
        disabled={fixed}
        options={Object.entries(GATEWAY_SCOPE_LABELS).map(([value, label]) => ({ value, label, disabled: value === 'ci' && !canManage }))}
        onChange={(value) => onChange({ scope: value as AgentEnvGateway['scope'], tools: [] })}
      />
      <Typography.Text type="secondary">
        {gateway.scope === 'env'
          ? msg('仅操作指定环境，调用时无法更换目标。')
          : gateway.scope === 'ci'
            ? msg('仅管理员可创建 CI 会话，请按流水线实际所需选择工具。')
            : msg('可在当前作用域内跨环境调用。涉及具体环境时请在调用中指定 env_id。')}
      </Typography.Text>
      {gateway.scope === 'env' && (
        <Input
          aria-label={msg('固定环境 ID')}
          placeholder={msg('填写运行时实例的环境 ID')}
          disabled={fixed}
          value={gateway.environmentID || ''}
          onChange={(event) => onChange({ ...gateway, environmentID: event.target.value.trim() })}
        />
      )}
      <Typography.Text strong>{msg('工具白名单')}</Typography.Text>
      {error && (
        <Alert
          showIcon
          type="error"
          title={msg('无法获取网关工具')}
          description={error}
          action={<Button onClick={onRetry}>{msg('重试')}</Button>}
        />
      )}
      {migration && !migration.tools.length && (
        <Alert type="info" title={msg('原凭据使用全部工具。新会话需要明确选择工具，目录将来新增的工具不会自动授权。')} />
      )}
      <Select
        mode="multiple"
        aria-label={msg('网关工具白名单')}
        allowClear
        loading={loading}
        disabled={locked}
        showSearch={{ optionFilterProp: 'label' }}
        placeholder={msg('按名称或操作搜索，至少选择一项')}
        value={gateway.tools}
        options={[
          { label: msg('只读工具'), options: options(true) },
          { label: msg('写入或执行工具'), options: options(false) },
        ]}
        onChange={(tools: string[]) => onChange({ ...gateway, tools })}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="small"
          disabled={locked || !choices.length}
          onClick={() => onChange({ ...gateway, tools: choices.filter(readOnlyTool) })}
        >
          {msg('仅选全部只读工具')}
        </Button>
        <Button size="small" danger disabled={locked || !choices.length} onClick={() => onChange({ ...gateway, tools: [...choices] })}>
          {msg('选中当前全部工具（含写入）')}
        </Button>
      </div>
      <GatewaySummary gateway={gateway} />
    </div>
  )
}
