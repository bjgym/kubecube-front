import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Form, Input, InputNumber, Modal, Select, Space, Tag, message } from 'antd'
import { Ban, Download, FileSearch, Play, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { environmentListRequest, errorMessage } from '../domain/helpers'
import type { E2ERun, EnvironmentInstance } from '../domain/types'
import { JsonPreview } from '../components/JsonPreview'
import { StateBlock } from '../components/StateBlock'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { toneTagColor, type Tone } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'

interface RunForm {
  cli_name: string
  model?: string
  prompt: string
  timeout_seconds: number
}

export function RunsView({
  context,
  selectedEnvId,
  onSelectEnvironment,
}: {
  context: AgentEnvContext
  selectedEnvId: string
  onSelectEnvironment: (envId: string) => void
}) {
  const queryClient = useQueryClient()
  const [startOpen, setStartOpen] = useState(false)
  const [activeRunId, setActiveRunId] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [form] = Form.useForm<RunForm>()

  const environmentsRequest = environmentListRequest(context.scope, {
    platformAdmin: context.platformAdmin,
    includeAllNamespaces: true,
  })
  const environments = useQuery({
    queryKey: [
      'agentenv',
      'environments',
      context.scope.cluster,
      context.scope.namespace,
      context.scope.tenant,
      context.scope.project,
      context.platformAdmin,
      true,
      false,
    ],
    queryFn: ({ signal }) => context.api.listEnvironments(environmentsRequest.filter, { signal }),
    enabled: environmentsRequest.enabled,
  })
  const selectedEnvironment = environments.data?.items.find((item: EnvironmentInstance) => item.id === selectedEnvId)
  const runs = useQuery({
    queryKey: ['agentenv', 'runs', selectedEnvId],
    queryFn: ({ signal }) => context.api.listRuns(selectedEnvId, { signal }),
    enabled: Boolean(selectedEnvId),
    refetchInterval: (query) => {
      const data = query.state.data as { items?: E2ERun[] } | undefined
      return data?.items?.some((run) => run.status === 'queued' || run.status === 'running') ? 3000 : false
    },
  })
  const detail = useQuery({
    queryKey: ['agentenv', 'run', selectedEnvId, activeRunId],
    queryFn: ({ signal }) => context.api.getRun(selectedEnvId, activeRunId, { signal }),
    enabled: Boolean(selectedEnvId && activeRunId),
    refetchInterval: 3000,
  })

  useEffect(() => {
    const items = environments.data?.items
    if (!items) return
    if (!items.some((item) => item.id === selectedEnvId)) onSelectEnvironment(items[0]?.id ?? '')
  }, [environments.data?.items, onSelectEnvironment, selectedEnvId])

  const start = useMutation({
    mutationFn: (values: RunForm) =>
      context.api.startRun(selectedEnvId, {
        cli_name: values.cli_name,
        prompt: values.prompt.trim(),
        env: values.model?.trim() ? { AGENTENV_MODEL: values.model.trim() } : undefined,
        timeout_seconds: values.timeout_seconds,
      }),
    onSuccess: async (run) => {
      setStartOpen(false)
      setDialogError('')
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runs', selectedEnvId] })
      setActiveRunId(run.id)
      void message.success('E2E 任务已提交')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const cancel = useMutation({
    mutationFn: (runId: string) => context.api.cancelRun(selectedEnvId, runId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runs', selectedEnvId] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'run', selectedEnvId] })
      void message.success('E2E 任务已取消')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后查看 E2E 执行记录。" />

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-runs-view">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">目标环境</span>
        <Select
          className="w-80"
          value={selectedEnvId || undefined}
          placeholder="选择环境实例"
          loading={environments.isLoading}
          options={(environments.data?.items ?? []).map((item: EnvironmentInstance) => ({
            value: item.id,
            label: `${item.name} (${item.id})`,
          }))}
          onChange={onSelectEnvironment}
        />
        <Button className="ml-auto" icon={<RefreshCw size={14} />} loading={runs.isFetching} onClick={() => void runs.refetch()}>
          刷新
        </Button>
        <Button
          type="primary"
          icon={<Play size={14} />}
          disabled={!selectedEnvId}
          onClick={() => {
            setDialogError('')
            form.setFieldsValue({ cli_name: 'claude', timeout_seconds: 600 })
            setStartOpen(true)
          }}
        >
          下发 E2E 任务
        </Button>
      </div>

      {runs.error ? <Alert type="error" showIcon title="E2E 执行记录加载失败" description={errorMessage(runs.error)} /> : null}
      <StateBlock
        loading={runs.isLoading}
        empty={!selectedEnvId || (!runs.isLoading && !runs.error && (runs.data?.items.length ?? 0) === 0)}
        emptyText={selectedEnvId ? '当前环境暂无 E2E 执行记录' : '请选择环境'}
      >
        <AgentEnvTable<E2ERun>
          rowKey="id"
          size="small"
          dataSource={runs.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 980 }}
          columns={[
            {
              title: 'Run ID',
              dataIndex: 'id',
              width: 150,
              fixed: 'left',
              render: (value: string) => <span className="font-mono">{value}</span>,
            },
            { title: 'CLI', dataIndex: 'cli_name', width: 90 },
            { title: '任务指令 / 提示词', dataIndex: 'prompt_or_command', minWidth: 260, ellipsis: true },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => <Tag color={toneTagColor(runStatusTone(value))}>{runStatusLabel(value)}</Tag>,
            },
            { title: '退出码', dataIndex: 'exit_code', width: 80, render: (value?: number | null) => value ?? '-' },
            { title: '创建时间', dataIndex: 'created_at', width: 190 },
            {
              title: '操作',
              key: 'actions',
              width: 200,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0}>
                  <Button type="link" size="small" icon={<FileSearch size={13} />} onClick={() => setActiveRunId(row.id)}>
                    日志与产物
                  </Button>
                  <Button
                    type="link"
                    danger
                    size="small"
                    icon={<Ban size={13} />}
                    disabled={row.status !== 'queued' && row.status !== 'running'}
                    loading={cancel.isPending && cancel.variables === row.id}
                    onClick={() => cancel.mutate(row.id)}
                  >
                    取消
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </StateBlock>

      <Modal
        open={startOpen}
        title={selectedEnvironment ? `下发 E2E 任务 · ${selectedEnvironment.name}` : '下发 E2E 任务'}
        width="min(640px, 96vw)"
        destroyOnHidden
        okText="立即执行"
        cancelText="取消"
        confirmLoading={start.isPending}
        onCancel={() => setStartOpen(false)}
        onOk={() => form.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {selectedEnvironment ? (
          <div className="mb-3 text-sm text-ink-sub">
            目标环境：<strong className="text-ink">{selectedEnvironment.name}</strong>{' '}
            <span className="font-mono text-xs">{selectedEnvironment.id}</span>
          </div>
        ) : null}
        <Form form={form} layout="vertical" onFinish={(values) => start.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="cli_name" label="Agent CLI">
              <Select options={[{ value: 'claude' }, { value: 'codex' }, { value: 'gemini' }, { value: 'opencode' }]} />
            </Form.Item>
            <Form.Item name="model" label="模型（可选）">
              <Input placeholder="例如 gpt-4.1 / claude-sonnet" />
            </Form.Item>
            <Form.Item name="timeout_seconds" label="超时（秒）">
              <InputNumber min={30} max={86400} className="w-full" />
            </Form.Item>
          </div>
          <Form.Item name="prompt" label="执行提示词" rules={[{ required: true, message: '请输入执行提示词' }]}>
            <Input.TextArea rows={5} placeholder="描述 E2E 验收目标与截图/报告要求；产物写入 $AGENTENV_ARTIFACT_DIR" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={Boolean(activeRunId)}
        size="min(900px, 96vw)"
        destroyOnHidden
        title={detail.data ? `E2E 执行详情：${detail.data.id}` : 'E2E 执行详情'}
        onClose={() => setActiveRunId('')}
      >
        <StateBlock loading={detail.isLoading} error={detail.error} minHeight={260}>
          {detail.data ? <RunDetail context={context} run={detail.data} onRefresh={() => void detail.refetch()} /> : null}
        </StateBlock>
      </Drawer>
    </section>
  )
}

function RunDetail({ context, run, onRefresh }: { context: AgentEnvContext; run: E2ERun; onRefresh: () => void }) {
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={toneTagColor(runStatusTone(run.status))}>{runStatusLabel(run.status)}</Tag>
        <span className="font-mono">退出码：{run.exit_code ?? '-'}</span>
        <Button className="ml-auto" size="small" icon={<RefreshCw size={13} />} onClick={onRefresh}>
          刷新
        </Button>
      </div>
      <Panel>
        <PanelBody>
          <Section title="执行日志">
            <JsonPreview value={run.log_summary || '暂无日志输出'} />
          </Section>
        </PanelBody>
      </Panel>
      <Panel>
        <PanelBody>
          <Section title="测试产物">
            {run.artifacts.length === 0 ? (
              <Alert type="info" showIcon title="暂无产物" />
            ) : (
              <div className="grid gap-3">
                {run.artifacts.map((artifact) => {
                  const url = context.api.artifactUrl(run.env_id, run.id, artifact.name)
                  return (
                    <div key={artifact.name} className="grid gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">
                          {artifact.name} ({artifact.size} B)
                        </span>
                        <Button className="ml-auto" type="link" size="small" icon={<Download size={13} />} href={url} target="_blank">
                          下载产物
                        </Button>
                      </div>
                      {/\.(png|jpg|jpeg|webp)$/i.test(artifact.name) ? (
                        <img
                          src={url}
                          alt={artifact.name}
                          className="max-h-96 max-w-full rounded-md border border-line-soft object-contain"
                        />
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </Section>
        </PanelBody>
      </Panel>
    </div>
  )
}

function runStatusTone(status: string): Tone {
  if (status === 'passed') return 'success'
  if (status === 'failed' || status === 'timeout') return 'danger'
  if (status === 'cancelled') return 'neutral'
  return 'warning'
}

function runStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: '排队中',
    running: '执行中',
    succeeded: '已成功',
    passed: '已通过',
    failed: '失败',
    timeout: '超时',
    cancelled: '已取消',
  }
  return labels[status] || status
}
