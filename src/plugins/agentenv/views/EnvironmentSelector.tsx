import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Select, Typography } from 'antd'
import { useEffect } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance } from '../domain/types'

export function useAgentEnvEnvironments(context: AgentEnvContext, selectedEnvId: string, onSelectEnvironment: (envId: string) => void) {
  const environments = useQuery({
    queryKey: [
      'agentenv',
      'environments',
      context.scope.cluster,
      context.scope.namespace,
      context.scope.tenant,
      context.scope.project,
      true,
      false,
    ],
    queryFn: ({ signal }) =>
      context.api.listEnvironments(
        {
          cluster: context.scope.cluster || undefined,
          tenant: context.scope.tenant || undefined,
          project: context.scope.project || undefined,
        },
        { signal },
      ),
    enabled: Boolean(context.scope.cluster),
  })

  useEffect(() => {
    const items = environments.data?.items
    if (!items) return
    if (!items.some((item) => item.id === selectedEnvId)) onSelectEnvironment(items[0]?.id ?? '')
  }, [environments.data?.items, onSelectEnvironment, selectedEnvId])

  return environments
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
  return (
    <>
      <Typography.Text strong>当前环境</Typography.Text>
      <Select
        className="w-80"
        value={selectedEnvId || undefined}
        placeholder="选择环境实例"
        loading={environments.isLoading}
        options={(environments.data?.items ?? []).map((item: EnvironmentInstance) => ({
          value: item.id,
          label: `${item.name} (${item.id})`,
        }))}
        onChange={onChange}
      />
    </>
  )
}

export function EnvironmentAlerts({
  environments,
  emptyDescription = '请先在「运行时实例」页创建环境；单环境 MCP Token 需要绑定一个环境。',
}: {
  environments: ReturnType<typeof useAgentEnvEnvironments>
  emptyDescription?: string
}) {
  return (
    <>
      {environments.error ? (
        <Alert
          type="error"
          showIcon
          title="环境列表加载失败"
          description={errorMessage(environments.error)}
          action={
            <Button size="small" onClick={() => void environments.refetch()}>
              重试
            </Button>
          }
        />
      ) : null}
      {!environments.isLoading && !environments.error && environments.data?.items.length === 0 ? (
        <Alert type="info" showIcon title="当前工作空间没有可用环境" description={emptyDescription} />
      ) : null}
    </>
  )
}
