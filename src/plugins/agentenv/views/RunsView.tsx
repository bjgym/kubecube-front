import { completedSessions } from '../domain/run-sessions'
import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AutoComplete, Button, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Tag, message } from 'antd'
import { Ban, FileSearch, Play, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { environmentListRequest, errorMessage, isVerificationRun } from '../domain/helpers'
import { cliHelp, runActive } from '../domain/targets'
import type { E2ERun, EnvironmentInstance } from '../domain/types'
import { JsonPreview } from '../components/JsonPreview'
import { TaskArtifacts } from '../components/TaskArtifacts'
import { StateBlock } from '../components/StateBlock'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { toneTagColor, type Tone } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'

interface RunForm {
  resume_session_id?: string
  write_mode?: 'workspace_write' | 'read_only'
  cli_name: string
  model?: string
  prompt: string
  timeout_seconds: number
}
const runModelLabels: Record<string, string> = {
  get configured() {
    return msg('已核对环境模型、协议和虚拟密钥授权')
  },
  get external() {
    return msg('环境使用自带配置，无法核验外部模型权限')
  },
  get inactive_key() {
    return msg('环境模型密钥已失效，请重新配置')
  },
  get provider_unavailable() {
    return msg('当前模型上游已不可用')
  },
  get protocol_unavailable() {
    return msg('当前环境未配置该 CLI 所需协议或协议已停用')
  },
  get exhausted() {
    return msg('环境模型额度已耗尽')
  },
  get model_unavailable() {
    return msg('当前部署模型已不在上游授权目录')
  },
  get responses_unverified() {
    return msg('当前为 OpenAI Chat 路由，尚未确认上游支持 Responses')
  },
  get unknown() {
    return msg('无法读取模型配置，仅可按环境默认配置运行')
  },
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
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [startTarget, setStartTarget] = useState('')
  const startOpen = Boolean(startTarget && startTarget === selectedEnvId)
  const [activeRunId, setActiveRunId] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [form] = Form.useForm<RunForm>()

  const environmentsRequest = environmentListRequest(context.scope, {
    platformAdmin: context.platformAdmin,
    includeAllNamespaces: true,
    includeDeleted: true,
    omitTenancyWhenAllNamespaces: true,
  })
  const environments = useQuery({
    queryKey: ['agentenv', 'environments', environmentsRequest.filter, context.platformAdmin, true, true, context.currentUser],
    queryFn: ({ signal }) => context.api.listEnvironments(environmentsRequest.filter, { signal }),
    enabled: environmentsRequest.enabled,
  })
  const selectedEnvironment = environments.data?.items.find((item: EnvironmentInstance) => item.id === selectedEnvId)
  const deleted = selectedEnvironment?.status === 'deleted'
  const active = Boolean(environmentsRequest.enabled && selectedEnvironment && !environments.error && !deleted)
  const missing = Boolean(
    environmentsRequest.enabled &&
    selectedEnvId &&
    !environments.error &&
    !environments.isLoading &&
    environments.data &&
    !selectedEnvironment,
  )
  const ready = useQuery({
    queryKey: ['agentenv', 'environment-status', selectedEnvId],
    queryFn: ({ signal }) => context.api.getEnvironmentStatus(selectedEnvId, { signal }),
    enabled: active && selectedEnvironment?.status === 'running',
    refetchInterval: (query) => (query.state.data?.runtime?.ready && query.state.data?.runtime?.envd_ok ? false : 5000),
  })
  const available =
    active &&
    selectedEnvironment?.status === 'running' &&
    !ready.error &&
    ready.data?.runtime?.ready &&
    ready.data?.runtime?.envd_ok &&
    (!ready.data?.environment?.id || ready.data.environment.id === selectedEnvId)
  const capabilities = useQuery({
    queryKey: ['agentenv', 'run-capabilities', context.currentUser, selectedEnvId],
    queryFn: async ({ signal }) => {
      const data = await context.api.getRunCapabilities(selectedEnvId, { signal })
      if (data.environment_id !== selectedEnvId || !Array.isArray(data.tools)) throw new Error(msg('返回的运行环境与目标不一致，请重试。'))
      return data
    },
    enabled: startOpen && !!available,
    gcTime: 0,
    retry: false,
  })
  const cliName = Form.useWatch('cli_name', form)
  const model = Form.useWatch('model', form)
  const readOnly = Form.useWatch('write_mode', form) === 'read_only'
  const tools = capabilities.error ? [] : (capabilities.data?.tools ?? [])
  const selectedTool = tools.find((t) => t.name === cliName)
  const models = selectedTool?.models ?? []
  const cliOptions = tools.map((tool) => ({
    value: tool.name,
    label: `${tool.name} · ${tool.installed === true ? msg('已安装') : tool.installed === false ? msg('未安装或不在 PATH 中') : msg('未探测到安装状态')} · ${runModelLabels[tool.model_status] ?? msg('未能核对模型授权')}`,
    disabled: tool.installed !== true || !['configured', 'external', 'responses_unverified', 'unknown'].includes(tool.model_status),
  }))
  const firstCLI = cliOptions.find((item) => !item.disabled)?.value
  useEffect(() => {
    if (startOpen && firstCLI && !form.getFieldValue('cli_name')) form.setFieldValue('cli_name', firstCLI)
  }, [startOpen, firstCLI, form])
  const invalidModel = Boolean(model?.trim() && selectedTool?.model_status !== 'external' && !models.includes(model.trim()))
  const resumeId = Form.useWatch('resume_session_id', form)
  const runs = useQuery({
    queryKey: ['agentenv', 'runs', selectedEnvId, context.currentUser],
    queryFn: ({ signal }) => context.api.listRuns(selectedEnvId, { signal }),
    enabled: active,
    refetchInterval: (query) => {
      const data = query.state.data as { items?: E2ERun[] } | undefined
      return data?.items?.some((run) => run.status === 'queued' || run.status === 'running') ? 3000 : false
    },
  })
  const sessions = completedSessions(runs.data?.items, cliName)
  const canRun =
    available &&
    !capabilities.isFetching &&
    !invalidModel &&
    cliOptions.some((opt) => opt.value === cliName && !opt.disabled) &&
    (!resumeId || sessions.some((session) => session.session_id === resumeId)) &&
    (!readOnly || capabilities.data?.supports_read_only === true)
  const detail = useQuery({
    queryKey: ['agentenv', 'run', selectedEnvId, activeRunId, context.currentUser],
    queryFn: ({ signal }) => context.api.getRun(selectedEnvId, activeRunId, { signal }),
    enabled: active && Boolean(activeRunId),
    refetchInterval: (query) => (runActive(query.state.data) ? 3000 : false),
  })

  useEffect(() => {
    const items = environments.data?.items
    if (!items || selectedEnvId) return
    const first = items.find((item) => item.status !== 'deleted')?.id ?? items[0]?.id ?? ''
    if (first) onSelectEnvironment(first)
  }, [environments.data?.items, onSelectEnvironment, selectedEnvId])
  const start = useMutation({
    mutationFn: (values: RunForm) =>
      context.api.startRun(selectedEnvId, {
        cli_name: values.cli_name,
        prompt: values.prompt.trim(),
        resume_session_id: values.resume_session_id,
        write_mode: values.write_mode,
        env: !readOnly && values.model?.trim() ? { AGENTENV_MODEL: values.model.trim() } : undefined,
        timeout_seconds: values.timeout_seconds,
      }),
    onSuccess: async (run) => {
      setStartTarget('')
      setDialogError('')
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runs', selectedEnvId] })
      setActiveRunId(run.id)
      void message.success(msg('E2E 任务已提交'))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const cancel = useMutation({
    mutationFn: (runId: string) => context.api.cancelRun(selectedEnvId, runId),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runs', selectedEnvId] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'run', selectedEnvId] })
      if (result.status === 'cancelled') void message.success(msg('E2E 任务 {{0}} 已取消', result.id))
      else void message.info(msg('任务 {{0}} 当前状态为{{1}}', result.id, runStatusLabel(result.status)))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  if (!context.scope.cluster) return <Alert type="info" showIcon title={msg('选择集群后查看 E2E 执行记录。')} />

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-runs-view">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{msg('目标环境')}</span>
        <Select
          className="w-80 min-w-0 max-w-full"
          value={selectedEnvId || undefined}
          placeholder={msg('选择环境实例')}
          loading={environments.isLoading}
          options={(environments.data?.items ?? []).map((item: EnvironmentInstance) => ({
            value: item.id,
            label:
              [`${item.name} (${item.id})`, item.tenant, item.project, item.namespace].filter(Boolean).join(' · ') +
              (item.status === 'deleted' ? msg(' · 已删除') : ''),
          }))}
          onChange={onSelectEnvironment}
        />
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          disabled={!environmentsRequest.enabled}
          loading={environments.isFetching || runs.isFetching || ready.isFetching}
          onClick={() => {
            if (environmentsRequest.enabled) void environments.refetch()
            if (active) void runs.refetch()
            if (active && selectedEnvironment?.status === 'running') void ready.refetch()
          }}
        >
          {msg('刷新')}
        </Button>
        <Button
          type="primary"
          icon={<Play size={14} />}
          disabled={!available}
          onClick={() => {
            setDialogError('')
            form.resetFields()
            form.setFieldsValue({ timeout_seconds: 600 })
            setStartTarget(selectedEnvId)
          }}
        >
          {msg('下发 E2E 任务')}
        </Button>
      </div>
      {!environmentsRequest.enabled ? <Alert type="warning" showIcon title={msg('请先选择集群和命名空间')} /> : null}
      {missing ? <Alert type="warning" showIcon title={msg('当前范围无法使用环境 {{0}}，请重新选择目标环境。', selectedEnvId)} /> : null}
      {environments.error ? (
        <Alert
          type="error"
          showIcon
          title={msg('目标环境加载失败')}
          description={errorMessage(environments.error)}
          action={
            <Button size="small" onClick={() => void environments.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {environmentsRequest.enabled && !environments.error && !environments.isLoading && environments.data?.items.length === 0 ? (
        <Alert type="info" showIcon title={msg('当前工作空间没有可用环境')} description={msg('请先创建可运行的环境。')} />
      ) : null}
      {deleted && !environments.error ? (
        <TaskArtifacts context={context} envId={selectedEnvId} />
      ) : (
        <>
          {active && !available && (
            <Alert
              type={ready.error ? 'error' : 'info'}
              title={ready.error ? errorMessage(ready.error) : msg('等待环境、运行时 Pod 与 envd 就绪后下发任务。')}
            />
          )}
          {runs.error ? <Alert type="error" showIcon title={msg('E2E 执行记录加载失败')} description={errorMessage(runs.error)} /> : null}
          <StateBlock
            loading={environments.isLoading || runs.isLoading}
            empty={!active || (!runs.isLoading && !runs.error && (runs.data?.items.length ?? 0) === 0)}
            emptyText={selectedEnvId ? msg('当前环境暂无 E2E 执行记录') : msg('请选择环境')}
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
                {
                  title: msg('执行方式'),
                  width: 128,
                  render: (_value, row) => (isVerificationRun(row) ? msg('源码只读验证') : row.cli_name),
                },
                { title: msg('任务指令 / 验证会话'), dataIndex: 'prompt_or_command', minWidth: 260, ellipsis: true },
                {
                  title: msg('状态'),
                  dataIndex: 'status',
                  width: 100,
                  render: (value: string) => <Tag color={toneTagColor(runStatusTone(value))}>{runStatusLabel(value)}</Tag>,
                },
                { title: msg('退出码'), dataIndex: 'exit_code', width: 80, render: (value?: number | null) => value ?? '-' },
                { title: msg('创建时间'), dataIndex: 'created_at', width: 190 },
                {
                  title: msg('操作'),
                  key: 'actions',
                  width: 200,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Space size={0}>
                      <Button type="link" size="small" icon={<FileSearch size={13} />} onClick={() => setActiveRunId(row.id)}>
                        {msg('日志与产物')}
                      </Button>
                      <Popconfirm
                        title={msg('取消 {{0}}（{{1}}）的任务 {{2}}？', selectedEnvironment?.name, selectedEnvId, row.id)}
                        okText={msg('取消任务')}
                        cancelText={msg('返回')}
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
                          {msg('取消')}
                        </Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]}
            />
          </StateBlock>
        </>
      )}

      <Modal
        open={active && startOpen}
        title={selectedEnvironment ? msg('下发 E2E 任务 · {{0}}', selectedEnvironment.name) : msg('下发 E2E 任务')}
        width="min(640px, 96vw)"
        destroyOnHidden
        okText={msg('立即执行')}
        cancelText={msg('取消')}
        okButtonProps={{ disabled: !canRun }}
        confirmLoading={start.isPending}
        onCancel={() => setStartTarget('')}
        onOk={() => form.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {selectedEnvironment ? (
          <div className="mb-3 text-sm text-ink-sub">
            {msg('目标环境：')}
            <strong className="text-ink">{selectedEnvironment.name}</strong>{' '}
            <span className="font-mono text-xs">{selectedEnvironment.id}</span>
          </div>
        ) : null}
        <Alert
          className="mb-3"
          type="info"
          title={msg(cliHelp)}
          description={
            <>
              {capabilities.isFetching ? (
                msg('正在核对运行环境的可执行文件和模型授权…')
              ) : capabilities.error ? (
                errorMessage(capabilities.error)
              ) : (
                <>
                  {capabilities.data?.checked_at && (
                    <>
                      {msg('检查于')} {new Date(capabilities.data.checked_at).toLocaleString()}
                      {msg('。')}{' '}
                    </>
                  )}
                  {selectedTool && (
                    <>
                      {runModelLabels[selectedTool.model_status]} {selectedTool.protocol}{' '}
                      {models.length > 0 ? ' ' + msg('· 默认模型') + ' ' + models[0] : ''}
                    </>
                  )}
                </>
              )}
              <Button size="small" type="link" loading={capabilities.isFetching} onClick={() => void capabilities.refetch()}>
                {msg('重新检查')}
              </Button>
            </>
          }
        />
        {!capabilities.isFetching && !capabilities.error && !firstCLI && (
          <Alert
            type="warning"
            title={msg('没有可直接执行的 CLI，请核对运行时安装、envd 版本及模型授权。')}
            description={cliOptions.map((o) => (
              <div key={o.value}>{o.label}</div>
            ))}
          />
        )}
        {invalidModel && <Alert type="error" title={msg('所填模型与该 CLI 环境授权不匹配，请改选候选或留空使用默认模型。')} />}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (canRun && values.cli_name === cliName) start.mutate(values)
          }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="cli_name" label="Agent CLI" rules={[{ required: true, message: msg('请选择可用 CLI') }]}>
              <Select
                options={cliOptions}
                loading={capabilities.isFetching}
                onChange={() => form.setFieldsValue({ model: undefined, write_mode: undefined, resume_session_id: undefined })}
              />
            </Form.Item>
            <Form.Item name="model" label={msg('模型（可选）')}>
              <AutoComplete
                disabled={readOnly || !selectedTool || selectedTool.model_status === 'unknown'}
                options={models.map((value) => ({ value }))}
                placeholder={models[0] ? msg('默认 {{0}}', models[0]) : msg('填写自带配置的模型或留空')}
              />
            </Form.Item>
            <Form.Item name="timeout_seconds" label={msg('超时（秒）')}>
              <InputNumber min={30} max={3600} className="w-full" />
            </Form.Item>
          </div>
          {selectedEnvironment?.workspace_layout === 'managed_v1' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Form.Item name="resume_session_id" label={msg('接续会话')}>
                <Select
                  allowClear
                  placeholder={msg('新会话')}
                  onChange={(id) => {
                    const mode = sessions.find((run) => run.session_id === id)?.write_mode
                    form.setFieldValue('write_mode', mode)
                    if (mode === 'read_only') form.setFieldValue('model', undefined)
                  }}
                  options={sessions.map((run) => ({
                    value: run.session_id,
                    label: run.prompt_or_command.slice(0, 80) + ' · ' + run.session_id,
                  }))}
                />
              </Form.Item>
              {(cliName === 'dsh' || cliName === 'codex') && (
                <Form.Item name="write_mode" label={msg('工作区权限')}>
                  <Select
                    placeholder={msg('工作区写入')}
                    options={[
                      { value: 'workspace_write', label: msg('工作区写入') },
                      { value: 'read_only', label: msg('只读分析'), disabled: !capabilities.data?.supports_read_only },
                    ]}
                    onChange={(mode) => {
                      if (mode === 'read_only') form.setFieldValue('model', undefined)
                    }}
                  />
                </Form.Item>
              )}
            </div>
          )}
          <Form.Item
            name="prompt"
            label={msg('执行提示词')}
            rules={[{ required: true, whitespace: true, message: msg('请输入执行提示词') }]}
          >
            <Input.TextArea rows={5} placeholder={msg('描述 E2E 验收目标与截图/报告要求；产物写入 $AGENTENV_ARTIFACT_DIR')} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={active && Boolean(activeRunId)}
        size="min(900px, 96vw)"
        destroyOnHidden
        title={detail.data ? msg('E2E 执行详情：{{0}}', detail.data.id) : msg('E2E 执行详情')}
        onClose={() => setActiveRunId('')}
      >
        <StateBlock loading={detail.isLoading} error={detail.error} minHeight={260}>
          {active && detail.data?.env_id === selectedEnvId && detail.data.id === activeRunId ? (
            <RunDetail key={activeRunId} context={context} run={detail.data} onRefresh={() => void detail.refetch()} />
          ) : null}
        </StateBlock>
      </Drawer>
    </section>
  )
}

function RunDetail({ context, run, onRefresh }: { context: AgentEnvContext; run: E2ERun; onRefresh: () => void }) {
  const msg = useMessage()
  const verification = isVerificationRun(run)
  const repositories = verification ? run.artifacts?.find((file) => file.repositories?.length)?.repositories : undefined
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={toneTagColor(runStatusTone(run.status))}>{runStatusLabel(run.status)}</Tag>
        {verification ? (
          <span>
            {msg('源码只读验证')} · {run.trigger_user}
          </span>
        ) : null}
        <span className="font-mono">
          {msg('退出码：')}
          {run.exit_code ?? '-'}
        </span>
        <Button className="ml-auto" size="small" icon={<RefreshCw size={13} />} onClick={onRefresh}>
          {msg('刷新')}
        </Button>
      </div>
      <Panel>
        <PanelBody>
          <Section title={verification ? msg('验证原因码') : msg('执行日志')}>
            <JsonPreview value={run.log_summary || (verification ? msg('暂无原因码') : msg('暂无日志输出'))} />
          </Section>
          {repositories?.length ? (
            <Section title={msg('受测仓库')}>
              {repositories.map((repo) => (
                <div key={repo.directory} className="grid min-w-0 gap-1 break-all py-1 text-xs">
                  <strong>{repo.directory || '.'}</strong>
                  <span className="font-mono">{msg('提交 {{0}}', repo.commit)}</span>
                  <span className="font-mono">{msg('补丁 SHA-256 {{0}}', repo.patch_sha256)}</span>
                </div>
              ))}
            </Section>
          ) : null}
        </PanelBody>
      </Panel>
      <TaskArtifacts context={context} envId={run.env_id} run={run} />
    </div>
  )
}

function runStatusTone(status: string): Tone {
  if (status === 'passed') return 'success'
  if (status === 'failed' || status === 'timeout' || status === 'invalid') return 'danger'
  if (status === 'cancelled') return 'neutral'
  return 'warning'
}

function runStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: msg('排队中'),
    running: msg('执行中'),
    succeeded: msg('已成功'),
    passed: msg('已通过'),
    failed: msg('失败'),
    timeout: msg('超时'),
    cancelled: msg('已取消'),
    invalid: msg('验证无效'),
    unarchived: msg('归档未完成'),
  }
  return labels[status] || status
}
