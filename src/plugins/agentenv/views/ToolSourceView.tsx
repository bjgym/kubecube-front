import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Progress, Select, Space, Switch, Tabs, Tag, Typography, message } from 'antd'
import { ArrowDown, ArrowUp, Plus, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AuditHistory } from '../components/AuditHistory'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { readinessLabel, toolSourceEntryStatus, toolSourceStatusLabel, toolSourceStatusTone } from '../domain/toolchain'
import type { ToolSourceJob, ToolSourceJobPayload, ToolSourceSettingsPayload, ToolSourceUpstream } from '../domain/types'
import { formatBytes, formatDate } from '@/utils/format'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import {
  Card,
  Metric,
  MetricGroup,
  Panel,
  PanelBody,
  PanelToolbar,
  Section,
  SectionTitle,
  ViewHeader,
} from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { IdePresetsPanel } from '../components/IdePresetsPanel'
import { canPrune, upstreamTestReason } from '../domain/maintenance'
type ToolSourceTab = 'catalog' | 'ide-presets' | 'settings' | 'jobs' | 'storage'

interface SettingsFormValues {
  allow_public?: boolean
  allow_on_demand: boolean
  upstreams: ToolSourceUpstream[]
}

function operationLabel(operation?: string): string {
  if (operation === 'sync') return msg('同步')
  if (operation === 'import') return msg('导入')
  if (operation === 'export') return msg('导出')
  if (operation === 'verify') return msg('校验')
  if (operation === 'prune') return msg('清理')
  if (operation === 'reconcile') return msg('修复目录与缓存')
  return operation || '—'
}

function jobStatusLabel(status?: string): string {
  if (status === 'queued') return msg('排队中')
  if (status === 'running') return msg('执行中')
  if (status === 'verifying') return msg('校验中')
  if (status === 'published' || status === 'succeeded') return msg('已完成')
  if (status === 'failed') return msg('失败')
  if (status === 'cancelled') return msg('已取消')
  return status || '—'
}

function jobStatusTone(status?: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (status === 'published' || status === 'succeeded') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'queued' || status === 'running' || status === 'verifying') return 'warning'
  if (status === 'cancelled') return 'neutral'
  return 'info'
}

function modeLabel(mode?: string): string {
  if (mode === 'online') return msg('在线')
  if (mode === 'offline') return msg('离线')
  return mode || '—'
}

function jobFailureText(job: ToolSourceJob): string {
  if (job.error) return job.error
  const failures = [...(job.failures ?? []), ...(job.missing ?? [])]
  return failures
    .map((failure) => {
      const target = [failure.tool, failure.version, failure.arch, failure.target].filter(Boolean).join('@')
      const reason = failure.message || failure.error || failure.code || msg('失败')
      return target ? `${target}: ${reason}` : reason
    })
    .join(msg('；'))
}

export function ToolSourceView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  const admin = Boolean(context.platformAdmin)
  const [page, setPage] = useState(1)
  const [failedOnly, setFailedOnly] = useState(false)
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<ToolSourceTab>('catalog')
  const [toolFilter, setToolFilter] = useState('')
  const [archFilter, setArchFilter] = useState<string | undefined>(undefined)
  const [settingsForm] = Form.useForm<SettingsFormValues>()
  const watchedUpstreams = Form.useWatch('upstreams', settingsForm) ?? []
  const [pruneId, setPruneId] = useState('')
  const [completedUpload, setCompletedUpload] = useState('')
  const [lastJob, setLastJob] = useState('')
  const [uploadMessage, setUploadMessage] = useState('')

  const status = useQuery({
    enabled: admin,
    queryKey: ['agentenv', 'tool-source', 'status'],
    queryFn: ({ signal }) => context.api.getToolSourceStatus({ signal }),
    refetchInterval: (q) =>
      q.state.data?.readiness === 'initializing' || q.state.data?.counts?.pending || q.state.data?.counts?.retrying ? 4000 : false,
  })
  const tools = useQuery({
    queryKey: ['agentenv', 'tool-source', 'tools', toolFilter, archFilter, page],
    queryFn: ({ signal }) =>
      context.api.listToolSourceTools(
        {
          tool: toolFilter.trim() || undefined,
          arch: archFilter,
          page,
          page_size: 20,
        },
        { signal },
      ),
  })
  const settings = useQuery({
    enabled: admin,
    queryKey: ['agentenv', 'tool-source', 'settings'],
    queryFn: ({ signal }) => context.api.getToolSourceSettings({ signal }),
  })
  const jobs = useQuery({
    enabled: admin,
    queryKey: ['agentenv', 'tool-source', 'jobs'],
    queryFn: ({ signal }) => context.api.listToolSourceJobs({ signal }),
    refetchInterval: (query) =>
      query.state.data?.items?.some((job) => ['queued', 'running', 'verifying'].includes(job.status)) ? 4000 : false,
  })

  useEffect(() => {
    if (!settings.data) return
    settingsForm.setFieldsValue({
      allow_public: settings.data.allow_public,
      allow_on_demand: settings.data.allow_on_demand,
      upstreams: settings.data.upstreams ?? [],
    })
  }, [settings.data, settingsForm])

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'status'] }),
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'jobs'] }),
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'tools'] }),
    ])
  }
  const [savedAt, setSavedAt] = useState(0)
  const saveSettings = useMutation({
    mutationFn: (values: SettingsFormValues) => {
      const payload: ToolSourceSettingsPayload = {
        revision: settings.data?.revision ?? '',
        allow_public: values.allow_public,
        allow_on_demand: Boolean(values.allow_on_demand),
        upstreams: (values.upstreams ?? []).map((upstream) => ({
          id: upstream.id?.trim() ?? '',
          base_url: upstream.base_url?.trim() ?? '',
          credentials_secret: upstream.credentials_secret?.trim() ?? '',
        })),
      }
      return context.api.updateToolSourceSettings(payload)
    },
    onSuccess: async (updated) => {
      setSavedAt(Date.now())
      queryClient.setQueryData(['agentenv', 'tool-source', 'settings'], updated)
      await invalidate()
      void message.success(msg('工具源配置已保存'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const checkUpstream = useMutation({
    mutationFn: (id: string) => context.api.checkToolSourceUpstream(id),
    onSuccess: (result, id) => {
      const detail = typeof result?.message === 'string' ? `：${result.message}` : ''
      const label = `${id} · ${settings.data?.upstreams.find((item) => item.id === id)?.base_url} · ${new Date().toLocaleString()}${detail}`
      if (result?.healthy === false) void message.error(label)
      else void message.success(label)
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'status'] })
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const createJob = useMutation({
    mutationFn: (payload: ToolSourceJobPayload) => context.api.createToolSourceJob(payload),
    onSuccess: async (job, input) => {
      setLastJob(job.id)
      if (input.upload_id) {
        setCompletedUpload('')
        setUploadMessage(msg('已提交导入任务') + ' ' + job.id)
      }
      await invalidate()
      void message.success(msg('任务 {{0}} 已提交', job.id))
    },
    onError: (error, input) => {
      if (input.upload_id) setUploadMessage(msg('上传已完成，导入任务提交失败 ·') + ' ' + errorMessage(error))
      void message.error(errorMessage(error))
    },
  })
  const retryJob = useMutation({
    mutationFn: (id: string) => context.api.retryToolSourceJob(id),
    onSuccess: async (job) => {
      setLastJob(job.id)
      await invalidate()
      void message.success(msg('任务 {{0}} 已重试', job.id))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const uploadArchive = useMutation({
    mutationFn: async (file: File) => {
      setCompletedUpload('')
      setUploadMessage(msg('正在计算离线包和分片摘要…'))
      const uploaded = await context.api.uploadToolSourceArchive(file, {
        onProgress: ({ partNumber, totalParts }) => setUploadMessage(msg('正在上传分片 {{0}}/{{1}}…', partNumber, totalParts)),
      })
      setUploadMessage(msg('上传完成（{{0}} 个分片），正在提交导入任务…', uploaded.parts))
      return uploaded.upload.id
    },
    onSuccess: (id) => {
      setCompletedUpload(id)
      createJob.mutate({ operation: 'import', upload_id: id })
    },
    onError: (error) => {
      setUploadMessage(msg('上传失败：{{0}}', errorMessage(error)))
      void message.error(errorMessage(error))
    },
  })
  const offline = status.data?.mode === 'offline'
  const failures = status.data?.targets?.filter((t) => t.status === 'failed') ?? []
  const retryFailures = (targets: typeof failures) =>
    createJob.mutate({
      operation: 'reconcile',
      targets: [...new Set(targets.map((t) => t.spec))],
      platforms: [...new Set(targets.map((t) => t.platform))],
    })
  const toolItems = tools.data?.items ?? []
  const jobItems = jobs.data?.items ?? []
  const previewQuery = useQuery({
    queryKey: ['agentenv', 'tool-source', 'prune', pruneId],
    queryFn: ({ signal }) => context.api.getToolSourceJob(pruneId, { signal }),
    enabled: admin && Boolean(pruneId),
    refetchInterval: (query) => (['queued', 'running', 'verifying'].includes(query.state.data?.status || '') ? 2000 : false),
  })
  const prunePreview = previewQuery.data
  const confirmed = canPrune(prunePreview, status.data?.revision) && !previewQuery.error && !status.error && !status.isFetching
  const archOptions = [...new Set(['amd64', 'arm64', ...toolItems.map((item) => item.arch)])]
    .filter(Boolean)
    .map((arch) => ({ value: arch, label: arch }))
  const usedBytes = Number(status.data?.used_bytes ?? 0)
  const totalBytes = Number(status.data?.total_bytes ?? 0)
  const usedPercent = totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0

  const submitOperation = (operation: string) => {
    createJob.mutate({ operation, ...(status.data?.revision ? { revision: status.data.revision } : {}) })
  }

  const runPrunePreview = () => {
    if (!status.data?.revision) return
    createJob.mutate(
      {
        operation: 'prune',
        revision: status.data.revision,
        preview: true,
      },
      { onSuccess: (job) => setPruneId(job.id) },
    )
  }

  const confirmPrune = () => {
    if (!confirmed || !prunePreview) return
    createJob.mutate(
      { operation: 'prune', revision: prunePreview.revision, preview_id: prunePreview.id },
      {
        onSuccess: () => setPruneId(''),
      },
    )
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-tool-source-view">
      <ViewHeader
        title={msg('开发工具源')}
        description={msg('系统级，共享给所有环境。切换集群不会切换制品库；所有环境共享同一份已发布清单。')}
        actions={
          <Button
            icon={<RefreshCw size={14} />}
            loading={status.isFetching || tools.isFetching || jobs.isFetching}
            onClick={() => {
              void tools.refetch()
              if (!admin) return
              void status.refetch()
              void settings.refetch()
              void jobs.refetch()
              void queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'ide-presets'] })
            }}
          >
            {msg('刷新')}
          </Button>
        }
      />
      {admin && (
        <>
          {lastJob && (
            <Alert
              type="info"
              title={msg('任务 {{0}} 已提交', lastJob)}
              action={
                <Button
                  onClick={() => {
                    setTab('jobs')
                    void jobs.refetch()
                  }}
                >
                  {msg('查看任务')}
                </Button>
              }
            />
          )}
          {status.error ? <Alert type="error" showIcon title={msg('制品源状态读取失败')} description={errorMessage(status.error)} /> : null}
          <Panel>
            <PanelBody>
              <Space size={[8, 8]} wrap>
                {status.data && <Tag color={toneTagColor('success')}>{msg('服务可访问')}</Tag>}
                {status.data?.readiness && (
                  <Tag color={toneTagColor(status.data.readiness === 'ready' ? 'success' : 'warning')}>{readinessLabel(status.data)}</Tag>
                )}
                {status.data?.by_platform?.map((row) => (
                  <Tag key={row.platform}>
                    {row.platform} {row.ready}/{row.target}
                  </Tag>
                ))}
                {failures.length > 0 && (
                  <Button onClick={() => setFailedOnly(!failedOnly)}>
                    {msg('失败项')} {failures.length}
                  </Button>
                )}
                <Tag>
                  {msg('当前清单')} {status.data?.revision || '—'}
                </Tag>
                <Tag>{msg('{{0}}模式', modeLabel(status.data?.mode))}</Tag>
                <Tag color={toneTagColor(status.data?.allow_on_demand ? 'success' : 'neutral')}>
                  {status.data?.allow_on_demand ? msg('允许回源') : msg('已关闭回源')}
                </Tag>
                <Typography.Text type="secondary">
                  {msg('已用')} {formatBytes(status.data?.used_bytes, 'B')} {msg('/ 总容量')} {formatBytes(status.data?.total_bytes, 'B')}
                </Typography.Text>
              </Space>
            </PanelBody>
          </Panel>
          {status.data?.catalog_error && (
            <Alert
              type="error"
              title={status.data.catalog_error}
              action={
                <Space>
                  <Button onClick={() => void status.refetch()}>{msg('刷新状态')}</Button>
                  <Button onClick={() => submitOperation('reconcile')}>{msg('发起修复任务')}</Button>
                </Space>
              }
            />
          )}
          {failedOnly && failures.length > 0 && (
            <Panel>
              <PanelBody>
                <Button loading={createJob.isPending} onClick={() => retryFailures(failures)}>
                  {msg('重试全部失败项')}
                </Button>
                {failures.map((t) => (
                  <div className="flex items-center gap-2" key={t.platform + t.spec}>
                    <Typography.Text code>{t.spec}</Typography.Text>
                    {t.platform} {msg('· 已尝试')} {t.attempts} {msg('次 ·')} {t.message}
                    <Button type="link" onClick={() => retryFailures([t])}>
                      {msg('重试')}
                    </Button>
                  </div>
                ))}
              </PanelBody>
            </Panel>
          )}
        </>
      )}
      <Tabs
        activeKey={admin ? tab : 'catalog'}
        onChange={(key) => setTab(key as ToolSourceTab)}
        items={[
          {
            key: 'catalog',
            label: admin ? msg('工具目录') : msg('已就绪工具目录'),
            children: (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    allowClear
                    aria-label={msg('工具筛选')}
                    className="w-56 max-w-full"
                    placeholder={msg('按工具过滤')}
                    value={toolFilter}
                    onChange={(event) => {
                      setPage(1)
                      setToolFilter(event.target.value)
                    }}
                  />
                  <Select
                    allowClear
                    aria-label={msg('架构筛选')}
                    className="w-40"
                    placeholder={msg('全部架构')}
                    value={archFilter}
                    onChange={(value: string | undefined) => {
                      setPage(1)
                      setArchFilter(value)
                    }}
                    options={archOptions}
                  />
                  {admin && (
                    <Space className="ml-auto" wrap>
                      <span>{msg('下列操作针对系统目录，筛选仅影响表格。')}</span>
                      <Button disabled={offline} loading={createJob.isPending} onClick={() => submitOperation('sync')}>
                        {msg('同步')}
                      </Button>
                      <Button
                        loading={createJob.isPending}
                        onClick={() => (status.data?.import_configured ? submitOperation('import') : setTab('jobs'))}
                      >
                        {status.data?.import_configured ? msg('导入已配置文件') : msg('上传离线包并导入')}
                      </Button>
                      <Button loading={createJob.isPending} onClick={() => submitOperation('export')}>
                        {msg('导出')}
                      </Button>
                      <Button loading={createJob.isPending} onClick={() => submitOperation('verify')}>
                        {msg('校验')}
                      </Button>
                    </Space>
                  )}
                </div>
                {tools.error ? (
                  <Alert type="error" showIcon title={msg('工具目录读取失败')} description={errorMessage(tools.error)} />
                ) : null}
                <AgentEnvTable
                  rowKey={(row) => `${row.tool}-${row.version}-${row.os ?? 'linux'}-${row.arch}-${row.sha256}`}
                  size="small"
                  loading={tools.isLoading}
                  dataSource={toolItems}
                  pagination={{
                    current: page,
                    onChange: setPage,
                    total: tools.data?.total,
                    showSizeChanger: false,
                    pageSize: 20,
                    hideOnSinglePage: true,
                  }}
                  scroll={{ x: 1080 }}
                  columns={[
                    { title: msg('工具'), dataIndex: 'tool', width: 120 },
                    { title: msg('精确版本'), dataIndex: 'version', width: 120 },
                    {
                      title: msg('架构'),
                      dataIndex: 'arch',
                      width: 110,
                      render: (value: string, row) => [row.os, value].filter(Boolean).join('/'),
                    },
                    { title: msg('规格'), dataIndex: 'spec', width: 140, render: (value?: string) => value || '—' },
                    { title: msg('大小'), dataIndex: 'size', width: 100, render: (value: number) => formatBytes(value, 'B') },
                    { title: msg('来源别名'), dataIndex: 'source', width: 130, render: (value?: string) => value || '—' },
                    {
                      title: 'SHA-256',
                      dataIndex: 'sha256',
                      width: 190,
                      render: (value?: string) =>
                        value ? (
                          <span className="font-mono" title={value}>
                            {value}
                          </span>
                        ) : (
                          '—'
                        ),
                    },
                    {
                      title: msg('缓存状态'),
                      key: 'cache',
                      width: 110,
                      render: (_value, row) => {
                        const cacheStatus = toolSourceEntryStatus(row)
                        return <Tag color={toneTagColor(toolSourceStatusTone(cacheStatus))}>{toolSourceStatusLabel(cacheStatus)}</Tag>
                      },
                    },
                  ]}
                />
              </div>
            ),
          },
          {
            key: 'ide-presets',
            label: msg('IDE 预设包'),
            children: <IdePresetsPanel context={context} />,
          },
          {
            key: 'settings',
            label: msg('上游与策略'),
            children: (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                {offline ? (
                  <Alert
                    type="warning"
                    showIcon
                    title={msg('当前离线模式')}
                    description={msg('离线模式优先于回源开关；平台不会向上游发起请求，开关不可用。')}
                  />
                ) : null}
                {settings.error ? (
                  <Alert type="error" showIcon title={msg('工具源配置读取失败')} description={errorMessage(settings.error)} />
                ) : null}
                <Form form={settingsForm} layout="vertical" onFinish={(values) => saveSettings.mutate(values)}>
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item
                      name="allow_on_demand"
                      label={msg('允许回源（按需下载）')}
                      valuePropName="checked"
                      extra={
                        offline ? msg('离线模式优先于回源开关，当前不可开启。') : msg('关闭后仅使用已缓存制品，缺失项会明确提示离线缺失。')
                      }
                    >
                      <Switch disabled={offline || status.data?.limits?.allow_on_demand === false} />
                    </Form.Item>
                    <Form.Item name="allow_public" label={msg('允许白名单公网回源')} valuePropName="checked" hidden={!status.data?.limits}>
                      <Switch disabled={offline || !status.data?.limits?.allow_public} />
                    </Form.Item>
                    <Form.Item label={msg('当前配置修订号')}>
                      <Input value={settings.data?.revision || status.data?.revision || '—'} readOnly />
                    </Form.Item>
                  </div>
                  <Section
                    title={msg('只读上游')}
                    description={msg('按优先级读取已配置的只读来源。凭据只保存授权别名，凭据内容不会进入配置、响应或审计。')}
                  >
                    <Form.List name="upstreams">
                      {(fields, { add, remove, move }) => (
                        <>
                          {fields.map((field, index) => {
                            const id = String(watchedUpstreams[index]?.id ?? '').trim()
                            const health = status.data?.upstreams?.find((item) => item.id === id)
                            const reason = upstreamTestReason(offline, watchedUpstreams[index], settings.data?.upstreams?.[index])
                            return (
                              <Card className="mb-2" tone="sunken" key={field.key}>
                                <div className="grid gap-3 md:grid-cols-3">
                                  <Form.Item
                                    name={[field.name, 'id']}
                                    label={msg('来源 ID')}
                                    rules={[{ required: true, message: msg('请输入来源 ID') }]}
                                  >
                                    <Input placeholder="corp" />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'base_url']}
                                    label={msg('只读地址')}
                                    rules={[{ required: true, message: msg('请输入只读地址') }]}
                                  >
                                    <Input placeholder="https://tools.example.internal/" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'credentials_secret']} label={msg('凭据别名')}>
                                    <Input placeholder={msg('agentenv-tools-read（不含凭据内容）')} />
                                  </Form.Item>
                                </div>
                                <Space wrap>
                                  {health ? (
                                    <Tag color={toneTagColor(health.healthy ? 'success' : 'danger')}>
                                      {health.healthy ? msg('连通正常') : msg('连通异常')}
                                      {health.message ? `：${health.message}` : ''}
                                    </Tag>
                                  ) : (
                                    <Tag>{msg('尚未检查')}</Tag>
                                  )}
                                  <Button
                                    size="small"
                                    icon={<ArrowUp size={13} />}
                                    disabled={index === 0}
                                    onClick={() => move(index, index - 1)}
                                  >
                                    {msg('上移')}
                                  </Button>
                                  <Button
                                    size="small"
                                    icon={<ArrowDown size={13} />}
                                    disabled={index === fields.length - 1}
                                    onClick={() => move(index, index + 1)}
                                  >
                                    {msg('下移')}
                                  </Button>
                                  <Button
                                    size="small"
                                    loading={checkUpstream.isPending && checkUpstream.variables === id}
                                    disabled={Boolean(reason)}
                                    title={reason || msg('测试已保存地址 {{0}}', watchedUpstreams[index]?.base_url)}
                                    onClick={() => checkUpstream.mutate(id)}
                                  >
                                    {msg('测试连通性')}
                                  </Button>
                                  {reason && <Typography.Text type="secondary">{reason}</Typography.Text>}
                                  <Button danger size="small" icon={<Trash2 size={13} />} onClick={() => remove(field.name)}>
                                    {msg('移除')}
                                  </Button>
                                </Space>
                              </Card>
                            )
                          })}
                          <Button
                            className="mb-3"
                            size="small"
                            icon={<Plus size={13} />}
                            onClick={() => add({ id: '', base_url: '', credentials_secret: '' })}
                          >
                            {msg('添加上游')}
                          </Button>
                        </>
                      )}
                    </Form.List>
                  </Section>
                  <Button type="primary" htmlType="submit" loading={saveSettings.isPending}>
                    {msg('保存工具源配置')}
                  </Button>
                </Form>
                {saveSettings.isSuccess && (
                  <AuditHistory
                    key={savedAt}
                    context={context}
                    entity="settings/tool-source"
                    revision={saveSettings.data?.revision}
                    updatedAt={savedAt}
                  />
                )}
              </div>
            ),
          },
          {
            key: 'jobs',
            label: msg('任务记录'),
            children: (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                <Panel>
                  <PanelToolbar
                    start={
                      <div className="grid gap-1">
                        <SectionTitle>{msg('离线包上传')}</SectionTitle>
                        <Typography.Text type="secondary">
                          {msg('浏览器按 8 MiB 二进制分片上传，支持断点续传；完成后自动提交导入任务。')}
                        </Typography.Text>
                      </div>
                    }
                    end={
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-sub">
                        <Upload size={14} />
                        <span>{msg('上传离线包')}</span>
                        <input
                          aria-label={msg('上传离线包')}
                          className="max-w-56"
                          type="file"
                          accept=".tar.gz,.tgz"
                          disabled={uploadArchive.isPending || createJob.isPending || Boolean(completedUpload)}
                          onChange={(event) => {
                            const file = event.target.files?.[0]
                            if (file) uploadArchive.mutate(file)
                            event.target.value = ''
                          }}
                        />
                      </label>
                    }
                  />
                  {uploadMessage ? (
                    <PanelBody>
                      <Typography.Text type={uploadMessage.includes(msg('失败')) ? 'danger' : 'secondary'}>{uploadMessage}</Typography.Text>
                      {completedUpload && (
                        <div>
                          {msg('已上传 ·')} {completedUpload}
                          <Button
                            disabled={createJob.isPending}
                            onClick={() => createJob.mutate({ operation: 'import', upload_id: completedUpload })}
                          >
                            {msg('仅重试提交导入任务')}
                          </Button>
                          <Button
                            disabled={createJob.isPending}
                            onClick={() => {
                              setCompletedUpload('')
                              setUploadMessage('')
                            }}
                          >
                            {msg('清除上传记录')}
                          </Button>
                        </div>
                      )}
                    </PanelBody>
                  ) : null}
                </Panel>
                {jobs.error ? <Alert type="error" showIcon title={msg('任务记录读取失败')} description={errorMessage(jobs.error)} /> : null}
                <AgentEnvTable<ToolSourceJob>
                  rowKey="id"
                  size="small"
                  loading={jobs.isLoading}
                  dataSource={lastJob ? [...jobItems].sort((a, b) => Number(b.id === lastJob) - Number(a.id === lastJob)) : jobItems}
                  expandable={{
                    expandedRowRender: (row) => (
                      <div>
                        {msg('工具与版本')} {row.targets?.join(msg('、')) || msg('全量')} {msg('· 平台')}{' '}
                        {row.platforms?.join(msg('、')) || msg('全部')} {msg('· 修订')} {row.target_revision || row.revision || '-'}{' '}
                        {msg('· 进度')} {row.progress || 0}
                        {msg('% · 上传')} {row.upload_id || msg('无')} · {jobFailureText(row) || row.error || msg('无失败项')}
                        {row.operation === 'prune' && row.preview && (
                          <Button
                            onClick={() => {
                              setPruneId(row.id)
                              setTab('storage')
                            }}
                          >
                            {msg('查看清理预览')}
                          </Button>
                        )}
                      </div>
                    ),
                  }}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  scroll={{ x: 900 }}
                  columns={[
                    {
                      title: msg('任务 ID'),
                      dataIndex: 'id',
                      width: 180,
                      render: (value: string) => <span className="font-mono">{value}</span>,
                    },
                    {
                      title: msg('操作'),
                      dataIndex: 'operation',
                      width: 100,
                      render: (value: string) => operationLabel(value),
                    },
                    {
                      title: msg('状态'),
                      dataIndex: 'status',
                      width: 110,
                      render: (value: string) => <Tag color={toneTagColor(jobStatusTone(value))}>{jobStatusLabel(value)}</Tag>,
                    },
                    {
                      title: msg('失败原因'),
                      key: 'error',
                      minWidth: 240,
                      render: (_value, row) => {
                        const failure = jobFailureText(row)
                        return failure ? <span className="text-danger">{failure}</span> : '—'
                      },
                    },
                    {
                      title: msg('创建时间'),
                      dataIndex: 'created_at',
                      width: 170,
                      render: (value: string) => formatDate(value, true),
                    },
                    {
                      title: msg('操作'),
                      key: 'actions',
                      width: 130,
                      render: (_value, row) => (
                        <Space size={0} wrap>
                          {row.status === 'failed' ? (
                            <Button
                              type="link"
                              size="small"
                              icon={<RotateCcw size={13} />}
                              loading={retryJob.isPending && retryJob.variables === row.id}
                              onClick={() => retryJob.mutate(row.id)}
                            >
                              {msg('重试')}
                            </Button>
                          ) : null}
                          {row.operation === 'export' && (row.status === 'succeeded' || row.status === 'published') ? (
                            <a href={context.api.toolSourceJobArchiveUrl(row.id)}>{msg('下载归档')}</a>
                          ) : null}
                        </Space>
                      ),
                    },
                  ]}
                />
              </div>
            ),
          },
          {
            key: 'storage',
            label: msg('存储'),
            children: (
              <div className="grid min-w-0 gap-3">
                <MetricGroup>
                  <Metric label={msg('当前清单')} value={status.data?.revision || '—'} />
                  <Metric label={msg('运行模式')} value={modeLabel(status.data?.mode)} />
                  <Metric
                    label={msg('已用容量')}
                    value={formatBytes(status.data?.used_bytes, 'B')}
                    suffix={`/ ${formatBytes(status.data?.total_bytes, 'B')}`}
                  />
                  <Metric label={msg('回源策略')} value={status.data?.allow_on_demand ? msg('允许回源') : msg('已关闭回源')} />
                </MetricGroup>
                <Panel>
                  <PanelBody>
                    <Section title={msg('容量使用')}>
                      <Progress percent={usedPercent} />
                      <Space size={[8, 8]} wrap>
                        <Tag>
                          {msg('已用')} {formatBytes(status.data?.used_bytes, 'B')}
                        </Tag>
                        <Tag>
                          {msg('总容量')} {formatBytes(status.data?.total_bytes, 'B')}
                        </Tag>
                        {status.data?.staging_bytes ? (
                          <Tag>
                            {msg('暂存')} {formatBytes(status.data.staging_bytes, 'B')}
                          </Tag>
                        ) : null}
                        {status.data?.preset_bytes ? (
                          <Tag>
                            {msg('预置')} {formatBytes(status.data.preset_bytes, 'B')}
                          </Tag>
                        ) : null}
                        {status.data?.reclaimable_bytes !== undefined ? (
                          <Tag>
                            {msg('可回收')} {formatBytes(status.data.reclaimable_bytes, 'B')}
                          </Tag>
                        ) : null}
                      </Space>
                    </Section>
                  </PanelBody>
                </Panel>
                <Panel>
                  <PanelBody>
                    <Section
                      title={msg('回收清理')}
                      description={msg('清理前先预览影响版本与预计释放空间；确认时会重新校验当前清单修订号和活动下载。')}
                    >
                      <Space wrap>
                        <Button loading={createJob.isPending} disabled={!status.data?.revision} onClick={runPrunePreview}>
                          {msg('预览清理影响')}
                        </Button>
                      </Space>
                      {previewQuery.isLoading && <span>{msg('正在读取预览任务…')}</span>}
                      {previewQuery.error && (
                        <Alert
                          type="error"
                          title={errorMessage(previewQuery.error)}
                          action={<Button onClick={() => void previewQuery.refetch()}>{msg('重试')}</Button>}
                        />
                      )}
                      {prunePreview ? (
                        <Card className="mt-3" tone="sunken">
                          <div className="grid gap-2">
                            <Typography.Text strong>
                              {msg('清理预览任务')} {prunePreview.id}
                            </Typography.Text>
                            <Typography.Text type="secondary">
                              {msg('预览修订')} {prunePreview.revision} {msg('· 当前修订')} {status.data?.revision || '—'} {msg('· 状态')}{' '}
                              {jobStatusLabel(prunePreview.status)}
                              {prunePreview.error ? `；${prunePreview.error}` : ''}
                            </Typography.Text>
                            {jobFailureText(prunePreview) ? (
                              <Typography.Text type="danger">{jobFailureText(prunePreview)}</Typography.Text>
                            ) : null}
                            {prunePreview.status === 'succeeded' && (
                              <>
                                <div>
                                  {msg('未被目录和缓存引用的制品 ·')} {prunePreview.prune_candidates?.length || 0} {msg('个，预计释放')}{' '}
                                  {formatBytes(prunePreview.reclaimable_bytes ?? 0, 'B')}
                                </div>
                                <pre className="max-h-48 overflow-auto">
                                  {prunePreview.prune_candidates?.join('\n') || msg('无可确认清理的候选')}
                                </pre>
                                {prunePreview.revision !== status.data?.revision && (
                                  <Alert type="warning" title={msg('修订号已变化，请重新预览。')} />
                                )}
                              </>
                            )}
                            <Space wrap>
                              <Button danger loading={createJob.isPending} onClick={confirmPrune} disabled={!confirmed}>
                                {msg('按修订号')} {prunePreview.revision || '—'} {msg('确认清理')}
                              </Button>
                              <Button onClick={() => setPruneId('')}>{msg('取消')}</Button>
                            </Space>
                          </div>
                        </Card>
                      ) : null}
                    </Section>
                  </PanelBody>
                </Panel>
              </div>
            ),
          },
        ].filter((item) => admin || item.key === 'catalog')}
      />
    </section>
  )
}
