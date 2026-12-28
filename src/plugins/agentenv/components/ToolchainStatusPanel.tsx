import { msg, useMessage } from '@/shell/i18n/messages'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Space, Table, Tag, Typography, message } from 'antd'
import { RefreshCw, RotateCcw } from 'lucide-react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { isToolchainBusy, toolStateLabel, toolStateTone, toolchainStateLabel, toolchainTone } from '../domain/toolchain'
import type { EnvironmentInstance, EnvironmentToolchain } from '../domain/types'
import { formatDate } from '@/utils/format'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'

const POLL_INTERVAL = 3000
const MAX_POLLS = 20

/** Environments without a running Runtime do not expose toolchain operations. */
export function environmentSupportsToolchain(env?: EnvironmentInstance | null): boolean {
  return Boolean(env && env.runtime_enabled !== false)
}

function failureSummary(toolchain: EnvironmentToolchain): string {
  const failures = toolchain.tools
    .filter((tool) => tool.state === 'failed' || Boolean(tool.message) || Boolean(tool.code))
    .map((tool) => {
      const detail = tool.message || tool.code || toolStateLabel(tool.state)
      return `${tool.tool} ${tool.requested || ''}：${detail}`.replace(/\s+：/, msg('：'))
    })
  if (failures.length) return failures.join(msg('；'))
  return msg('部分开发工具未安装成功，请查看每个工具的状态后重试。')
}

/**
 * Live toolchain state for one Runtime. The panel is reused by the runtime
 * environment inspector and by the AI workbench so both surfaces render the
 * same per-tool source, requested/effective version, failure reason and retry.
 */
export function ToolchainStatusPanel({ context, envId, enabled = true }: { context: AgentEnvContext; envId?: string; enabled?: boolean }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [pollBase, setPollBase] = useState(
    () => queryClient.getQueryState(['agentenv', 'environment-toolchain', envId])?.dataUpdateCount ?? 0,
  )
  const queryEnabled = enabled && Boolean(envId) && typeof context.api.getEnvironmentToolchain === 'function'
  const toolchain = useQuery({
    queryKey: ['agentenv', 'environment-toolchain', envId],
    queryFn: ({ signal }) => context.api.getEnvironmentToolchain(envId!, { signal }),
    enabled: queryEnabled,
    refetchInterval: (query) =>
      isToolchainBusy(query.state.data?.state) && query.state.dataUpdateCount - pollBase < MAX_POLLS ? POLL_INTERVAL : false,
  })
  const retry = useMutation({
    mutationFn: () => {
      if (typeof context.api.retryEnvironmentToolchain !== 'function') {
        throw new Error(msg('当前版本不支持重试工具链安装'))
      }
      return context.api.retryEnvironmentToolchain(envId!)
    },
    onSuccess: async (next) => {
      setPollBase(queryClient.getQueryState(['agentenv', 'environment-toolchain', envId])?.dataUpdateCount ?? 0)
      if (next) queryClient.setQueryData(['agentenv', 'environment-toolchain', envId], next)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-toolchain', envId] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void message.success(msg('已提交工具链补装'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  if (!enabled || !envId) return null
  const data = toolchain.data
  const paused = (queryClient.getQueryState(['agentenv', 'environment-toolchain', envId])?.dataUpdateCount ?? 0) - pollBase >= MAX_POLLS
  const abnormal = data ? ['degraded', 'failed'].includes(data.state) || data.tools.some((tool) => tool.state === 'failed') : false
  const canRetry = toolchainRetryable(data)

  return (
    <Panel data-testid="agentenv-toolchain-panel">
      <PanelToolbar
        start={<SectionTitle>{msg('开发工具链')}</SectionTitle>}
        end={
          <Space size={6} wrap>
            <Button size="small" icon={<RefreshCw size={14} />} loading={toolchain.isFetching} onClick={() => void toolchain.refetch()}>
              {msg('刷新')}
            </Button>
            <Button
              size="small"
              icon={<RotateCcw size={14} />}
              loading={retry.isPending}
              disabled={!canRetry || typeof context.api.retryEnvironmentToolchain !== 'function'}
              onClick={() => retry.mutate()}
            >
              {msg('重试')}
            </Button>
          </Space>
        }
      />
      <PanelBody>
        {toolchain.isLoading ? <Typography.Text type="secondary">{msg('正在读取工具链状态…')}</Typography.Text> : null}
        {toolchain.error ? (
          <Alert
            type="warning"
            showIcon
            title={msg('工具链状态读取失败')}
            description={errorMessage(toolchain.error)}
            action={
              <Button size="small" onClick={() => void toolchain.refetch()}>
                {msg('重试')}
              </Button>
            }
          />
        ) : null}
        {!toolchain.isLoading && !toolchain.error && !data ? <Typography.Text type="secondary">{msg('待查询')}</Typography.Text> : null}
        {data ? (
          <div className="grid min-w-0 gap-3">
            <Space size={[6, 6]} wrap>
              <Tag color={toneTagColor(toolchainTone(data.state))}>{toolchainStateLabel(data.state)}</Tag>
              {data.updated_at ? (
                <Typography.Text type="secondary">
                  {msg('最近状态：')}
                  {formatDate(data.updated_at, true)}
                </Typography.Text>
              ) : null}
              {data.message || data.code ? <Typography.Text type="secondary">{data.message || data.code}</Typography.Text> : null}
              {isToolchainBusy(data.state) ? (
                <Typography.Text type="secondary">
                  {paused
                    ? msg('自动轮询已于 {{0}} 暂停，请手动刷新。', new Date(toolchain.dataUpdatedAt).toLocaleTimeString())
                    : msg('平台正在安装工具，最多自动查询 20 次。')}
                </Typography.Text>
              ) : null}
            </Space>
            {abnormal ? <Alert type="error" showIcon title={msg('工具链初始化异常')} description={failureSummary(data)} /> : null}
            <Table
              size="small"
              rowKey={(row) => `${row.tool}-${row.requested}-${row.source ?? ''}`}
              pagination={false}
              dataSource={data.tools}
              locale={{ emptyText: msg('未声明开发工具') }}
              columns={[
                { title: msg('工具'), dataIndex: 'tool', width: 120 },
                {
                  title: msg('来源'),
                  dataIndex: 'source',
                  width: 110,
                  render: (value?: string) => value || '—',
                },
                { title: msg('请求版本'), dataIndex: 'requested', width: 110, render: (value?: string) => value || '—' },
                { title: msg('生效版本'), dataIndex: 'version', width: 110, render: (value?: string) => value || '—' },
                {
                  title: msg('状态'),
                  dataIndex: 'state',
                  width: 110,
                  render: (value: string) => <Tag color={toneTagColor(toolStateTone(value))}>{toolStateLabel(value)}</Tag>,
                },
                {
                  title: msg('失败原因'),
                  key: 'reason',
                  minWidth: 220,
                  render: (_value, row) => (
                    <div className="grid gap-0.5">
                      {row.message ? <span>{row.message}</span> : null}
                      {row.code ? <span className="font-mono text-2xs text-ink-weak">{row.code}</span> : null}
                      {!row.message && !row.code ? <span className="text-ink-weak">—</span> : null}
                    </div>
                  ),
                },
              ]}
            />
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  )
}

function toolchainRetryable(data?: EnvironmentToolchain): boolean {
  if (!data) return false
  if (isToolchainBusy(data.state)) return false
  if (data.state === 'degraded' || data.state === 'failed') return true
  return data.tools.some((tool) => tool.state === 'failed' || tool.retryable === true)
}
