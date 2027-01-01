import { msg, useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Select, Typography } from 'antd'
import { useEffect } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { environmentListRequest, errorMessage } from '../domain/helpers'
import type { EnvironmentInstance } from '../domain/types'

export function useAgentEnvEnvironments(context: AgentEnvContext, selectedEnvId: string, onSelectEnvironment: (envId: string) => void) {
  const request = environmentListRequest(context.scope, {
    platformAdmin: context.platformAdmin,
    includeAllNamespaces: true,
    omitTenancyWhenAllNamespaces: true,
  })
  const environments = useQuery({
    queryKey: ['agentenv', 'environments', request.filter],
    queryFn: ({ signal }) => context.api.listEnvironments(request.filter, { signal }),
    enabled: request.enabled,
  })

  useEffect(() => {
    const first = environments.data?.items[0]
    if (!selectedEnvId && first && !environments.error && request.enabled) onSelectEnvironment(first.id)
  }, [environments.data?.items, environments.error, onSelectEnvironment, selectedEnvId, request.enabled])
  const selected =
    request.enabled && !environments.error
      ? environments.data?.items.find((item) => item.id === selectedEnvId && item.status !== 'deleted')
      : undefined
  return { ...environments, selected, selectedEnvId, enabled: request.enabled }
}

export function EnvironmentSelect({
  environments,
  selectedEnvId,
  onChange,
}: {
  environments: ReturnType<typeof useAgentEnvEnvironments>
  selectedEnvId: string
  onChange: (envId: string) => void
}) {
  const msg = useMessage()

  return (
    <>
      <Typography.Text strong>{msg('当前环境')}</Typography.Text>
      <Select
        className="w-80 min-w-0 max-w-full"
        value={selectedEnvId || undefined}
        placeholder={msg('选择环境实例')}
        loading={environments.isLoading}
        options={(environments.data?.items ?? []).map((item: EnvironmentInstance) => ({
          value: item.id,
          label: [`${item.name} (${item.id})`, item.tenant, item.project, item.namespace].filter(Boolean).join(' · '),
          disabled: item.status === 'deleted',
        }))}
        onChange={onChange}
      />
    </>
  )
}

export function EnvironmentAlerts({
  environments,
  emptyDescription = msg('请先在「工作环境」页创建环境；单环境 MCP Token 需要绑定一个环境。'),
  disabledNote,
}: {
  environments: ReturnType<typeof useAgentEnvEnvironments>
  emptyDescription?: string
  disabledNote?: string
}) {
  const msg = useMessage()

  if (!environments.enabled && disabledNote) return <Typography.Text type="secondary">{disabledNote}</Typography.Text>
  if (!environments.enabled) return <Alert type="warning" showIcon title={msg('请先选择集群和命名空间')} />
  if (!environments.error && !environments.isLoading && !environments.selected && environments.selectedEnvId)
    return <Alert type="warning" showIcon title={msg('当前范围无法使用环境 {{0}}，请重新选择目标环境。', environments.selectedEnvId)} />
  return (
    <>
      {environments.error ? (
        <Alert
          type="error"
          showIcon
          title={msg('环境列表加载失败')}
          description={errorMessage(environments.error)}
          action={
            <Button size="small" onClick={() => void environments.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {!environments.isLoading && !environments.error && environments.data?.items.length === 0 ? (
        <Alert type="info" showIcon title={msg('当前工作空间没有可用环境')} description={emptyDescription} />
      ) : null}
    </>
  )
}
