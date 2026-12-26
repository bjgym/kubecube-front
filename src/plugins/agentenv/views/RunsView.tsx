import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AutoComplete, Button, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Tag, message } from 'antd'
import { Ban, Download, FileSearch, Play, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { cliHelp, providerAvailable, runActive } from '../domain/targets'
import { EnvironmentAlerts, EnvironmentSelect, useAgentEnvEnvironments } from './EnvironmentSelector'
import type { E2ERun } from '../domain/types'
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

  const environments = useAgentEnvEnvironments(context, selectedEnvId, onSelectEnvironment)
  const selectedEnvironment = environments.selected
  const ready = useQuery({
    queryKey: ['agentenv', 'environment-status', selectedEnvId],
    queryFn: ({ signal }) => context.api.getEnvironmentStatus(selectedEnvId, { signal }),
    enabled: selectedEnvironment?.status === 'running',
    refetchInterval: (query) => (query.state.data?.runtime?.ready && query.state.data?.runtime?.envd_ok ? false : 5000),
  })
  const available =
    selectedEnvironment?.status === 'running' &&
    !ready.error &&
    ready.data?.runtime?.ready &&
    ready.data?.runtime?.envd_ok &&
    (!ready.data?.environment?.id || ready.data.environment.id === selectedEnvId)
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
    enabled: startOpen,
  })
  const models = Array.from(
    new Set(
      providers.data?.items.filter((p) => providerAvailable(p, selectedEnvironment?.tenant)).flatMap((p) => p.allowed_models ?? []) ?? [],
    ),
  )
  const model = Form.useWatch('model', form)
  const tools = selectedEnvironment?.toolchain?.tools ?? []
  const cliOptions = ['claude', 'codex', 'gemini', 'opencode'].map((value) => {
    const info = tools.find((tool) => tool.tool === value)
    return {
      value,
      label: `${value} · ${info?.state || '未探测，请核对镜像'}`,
      disabled: info?.state === 'failed' || info?.state === 'missing',
    }
  })
  const runs = useQuery({
    queryKey: ['agentenv', 'runs', selectedEnvId],
    queryFn: ({ signal }) => context.api.listRuns(selectedEnvId, { signal }),
    enabled: Boolean(selectedEnvironment),
    refetchInterval: (query) => {
      const data = query.state.data as { items?: E2ERun[] } | undefined
      return data?.items?.some((run) => run.status === 'queued' || run.status === 'running') ? 3000 : false
    },
  })
  const detail = useQuery({
    queryKey: ['agentenv', 'run', selectedEnvId, activeRunId],
    queryFn: ({ signal }) => context.api.getRun(selectedEnvId, activeRunId, { signal }),
    enabled: Boolean(selectedEnvironment && activeRunId),
    refetchInterval: (query) => (runActive(query.state.data) ? 3000 : false),
  })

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
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runs', selectedEnvId] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'run', selectedEnvId] })
      if (result.status === 'cancelled') void message.success(`E2E 任务 ${result.id} 已取消`)
      else void message.info(`任务 ${result.id} 当前状态为${runStatusLabel(result.status)}`)
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后查看 E2E 执行记录。" />

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-runs-view">
      <div className="flex flex-wrap items-center gap-2">
        <EnvironmentSelect environments={environments} selectedEnvId={selectedEnvId} onChange={onSelectEnvironment} />
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={runs.isFetching || environments.isFetching || ready.isFetching}
          onClick={() => {
            if (environments.enabled) void environments.refetch()
            if (selectedEnvironment) void runs.refetch()
            if (selectedEnvironment?.status === 'running') void ready.refetch()
          }}
        >
          刷新
        </Button>
        <Button
          type="primary"
          icon={<Play size={14} />}
          disabled={!available}
          onClick={() => {
            setDialogError('')
            form.setFieldsValue({ cli_name: cliOptions.find((item) => !item.disabled)?.value, timeout_seconds: 600 })
            setStartOpen(true)
          }}
        >
          下发 E2E 任务
        </Button>
      </div>
      <EnvironmentAlerts environments={environments} emptyDescription="请先创建可运行的环境。" />
      {selectedEnvironment && !available && (
        <Alert
          type={ready.error ? 'error' : 'info'}
          title={ready.error ? errorMessage(ready.error) : '等待环境、运行时 Pod 与 envd 就绪后下发任务。'}
        />
      )}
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
                  <Popconfirm
                    title={`取消 ${selectedEnvironment?.name}（${selectedEnvId}）的任务 ${row.id}？`}
                    okText="取消任务"
                    cancelText="返回"
                    onConfirm={() => cancel.mutate(row.id)}
                    disabled={!runActive(row) || !selectedEnvironment}
                  >
                    <Button
                      type="link"
                      danger
                      size="small"
                      icon={<Ban size={13} />}
                      disabled={!runActive(row) || !selectedEnvironment}
                      loading={cancel.isPending && cancel.variables === row.id}
                    >
                      取消
                    </Button>
                  </Popconfirm>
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
        okButtonProps={{ disabled: !available }}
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
        <Alert
          className="mb-3"
          type="info"
          title={cliHelp}
          description="CLI 来自环境工具链记录，未探测的工具需自行确认已安装。模型候选来自当前租户可用上游，实际授权以环境密钥为准。"
        />
        {model?.trim() && !models.includes(model.trim()) && (
          <Alert type="warning" title="所填模型未在可用目录中找到，请核对自带密钥或提供方。" />
        )}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (available) start.mutate(values)
          }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="cli_name" label="Agent CLI" rules={[{ required: true, message: '请选择可用 CLI' }]}>
              <Select options={cliOptions} />
            </Form.Item>
            <Form.Item name="model" label="模型（可选）">
              <AutoComplete options={models.map((value) => ({ value }))} placeholder="选择目录模型或填写自带密钥的模型" />
            </Form.Item>
            <Form.Item name="timeout_seconds" label="超时（秒）">
              <InputNumber min={30} max={86400} className="w-full" />
            </Form.Item>
          </div>
          <Form.Item name="prompt" label="执行提示词" rules={[{ required: true, whitespace: true, message: '请输入执行提示词' }]}>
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
            {!Array.isArray(run.artifacts) ? (
              <Alert type="error" title="未获取到产物清单，请刷新重试。" />
            ) : run.artifacts.length === 0 ? (
              <Alert
                type="info"
                title={runActive(run) ? '正在等待产物' : '任务结束，未生成产物'}
                description="产物应写入 $AGENTENV_ARTIFACT_DIR 目录。"
              />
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
                          onError={(event) => {
                            event.currentTarget.alt = '预览失败，请下载产物查看'
                          }}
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
