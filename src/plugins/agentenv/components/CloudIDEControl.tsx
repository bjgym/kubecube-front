import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popover, Progress, Select, Space, Tag, Tooltip, message } from 'antd'
import { Code2, ExternalLink, RefreshCw, Terminal } from 'lucide-react'
import { useState } from 'react'
import { formatBytes } from '@/utils/format'
import { useMessage } from '@/shell/i18n/messages'
import { ApiError } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { availableIDEProfiles, ideDisabledReason, ideError, ideQueryOptions, openIDE, workspaceUsagePercent } from '../domain/ide'
import type { IDEProfile, WorkspaceCacheCleanupResult } from '../domain/types'
import { RuntimeProcessesModal } from './RuntimeProcessesModal'

interface Props {
  context: AgentEnvContext
  envId: string
  name: string
  className?: string
  disabled?: boolean
  taskBusy?: boolean
  disabledReason?: string
  onCreateManaged?: () => void
  onStartEnvironment?: () => void
}

type IDEChange = { action: 'start'; profile?: IDEProfile } | { action: 'stop' }

export function CloudIDEControl(props: Props) {
  const msg = useMessage()
  const reason = props.disabledReason ?? (props.disabled ? msg('环境就绪后可使用云端 IDE。') : undefined)
  const tooltipTitle = (reason: string, legacy: boolean) =>
    legacy && props.onCreateManaged ? (
      <span className="inline-flex flex-wrap items-center gap-1">
        <span>{reason}</span>
        <button
          type="button"
          className="bg-transparent text-brand-fg border-0 p-0 cursor-pointer underline underline-offset-2"
          onClick={props.onCreateManaged}
        >
          {msg('新建托管工作环境')}
        </button>
      </span>
    ) : (
      reason
    )
  if (reason) {
    const legacy = isLegacyWorkspaceReason(reason, msg)
    return (
      <Tooltip title={tooltipTitle(reason, legacy)}>
        <span
          data-testid={`agentenv-cloud-ide-${props.envId}`}
          className={['inline-flex', props.className].filter(Boolean).join(' ')}
          tabIndex={0}
        >
          <Button type="default" size="small" className={props.className} icon={<Code2 size={13} aria-hidden />} disabled>
            {msg('云端 IDE')}
          </Button>
        </span>
      </Tooltip>
    )
  }
  return <ActiveCloudIDEControl {...props} />
}

function isLegacyWorkspaceReason(reason: string, msg: (key: string) => string) {
  return (
    reason === msg('外部静态 PVC 不支持云端 IDE；请新建托管工作环境。') ||
    reason === msg('当前环境使用临时卷，不支持云端 IDE；请新建托管工作环境。')
  )
}

function ActiveCloudIDEControl({ context, envId, name, className, disabled, taskBusy, onCreateManaged }: Props) {
  const msg = useMessage()
  const { api } = context
  const client = useQueryClient()
  const [modal, holder] = Modal.useModal()
  const [open, setOpen] = useState(false)
  const [processesOpen, setProcessesOpen] = useState(false)
  const [profileState, setProfileState] = useState<{ envId: string; profile: IDEProfile }>()
  const [cleanupState, setCleanupState] = useState<{ envId: string; result: WorkspaceCacheCleanupResult }>()
  const profileChoice = profileState?.envId === envId ? profileState.profile : undefined
  const cleanupResult = cleanupState?.envId === envId ? cleanupState.result : undefined
  const setProfileChoice = (profile?: IDEProfile) => setProfileState(profile ? { envId, profile } : undefined)
  const setCleanupResult = (result: WorkspaceCacheCleanupResult) => setCleanupState({ envId, result })
  const options = ideQueryOptions(api, envId)
  const query = useQuery({
    ...options,
    enabled: !disabled && Boolean(envId),
    refetchInterval: ({ state }) => {
      if (!open || state.error) return false
      return state.data?.status === 'starting' || state.data?.status === 'stopping' ? 2000 : 10000
    },
  })
  const workspaceUsageSupported = typeof api.getWorkspaceUsage === 'function'
  const usageKey = ['agentenv', 'workspace-usage', envId]
  const usageQuery = useQuery({
    queryKey: usageKey,
    queryFn: ({ signal }) => api.getWorkspaceUsage(envId, { signal }),
    enabled: open && !disabled && Boolean(envId) && workspaceUsageSupported,
    staleTime: 0,
    retry: false,
  })
  const change = useMutation({
    mutationFn: (input: IDEChange) =>
      input.action === 'start' ? api.startEnvironmentIDE(envId, input.profile) : api.stopEnvironmentIDE(envId),
    onSuccess: async (view, input) => {
      await client.cancelQueries({ queryKey: options.queryKey })
      client.setQueryData(options.queryKey, view)
      if (input.action === 'start') {
        setProfileChoice(view.resource_profile)
        void client.invalidateQueries({ queryKey: usageKey })
      }
      if (input.action === 'stop') {
        void client.invalidateQueries({ queryKey: ['agentenv', 'environment-status', envId] })
        void client.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      }
    },
    onError: (error) => {
      setProfileChoice(undefined)
      void message.error(ideError(error))
      void query.refetch()
    },
  })
  const cleanup = useMutation({
    mutationFn: () => api.cleanupWorkspaceCache(envId, []),
    onSuccess: (result) => {
      setCleanupResult(result)
      client.setQueryData(usageKey, result.usage)
      void message.success(msg('已释放 {{0}} 的包缓存', formatBytes(result.freed_bytes, 'B')))
    },
    onError: (error) => {
      void message.error(ideError(error))
      void usageQuery.refetch()
    },
  })
  const [opening, setOpening] = useState(false)
  const ide = query.data
  const activeProfile = ide?.resource_profile ?? 'standard'
  const selectedProfile = profileChoice ?? activeProfile
  const profileOptions = availableIDEProfiles(ide)
  const applyProfile = (next: IDEProfile) => {
    if (!ide || ide.status === 'stopped' || ide.status === 'failed') {
      setProfileChoice(next)
      return
    }
    if (next === ide.resource_profile) {
      setProfileChoice(next)
      return
    }
    modal.confirm({
      title: msg('切换云端 IDE 资源规格？'),
      content: msg('切换规格仅重建云端 IDE 容器，Runtime 与工作区文件、扩展保持无损'),
      okText: msg('确认切换'),
      cancelText: msg('取消'),
      onOk: () => {
        setProfileChoice(next)
        change.mutate({ action: 'start', profile: next })
      },
      onCancel: () => setProfileChoice(undefined),
    })
  }
  const confirmCleanup = () => {
    if (!workspaceUsageSupported || typeof api.cleanupWorkspaceCache !== 'function') return
    modal.confirm({
      title: msg('清理可清理的包缓存？'),
      content: msg('将清理未被占用的包缓存，正在使用的缓存会自动跳过；源码、工具链和 IDE 配置不受影响。'),
      okText: msg('确认清理'),
      cancelText: msg('取消'),
      onOk: async () => {
        try {
          await cleanup.mutateAsync()
        } catch {
          // The mutation error handler reports the failure.
        }
      },
    })
  }
  const launch = async () => {
    if (!ide) return
    setOpening(true)
    try {
      await openIDE(api, envId, ide)
    } catch (error) {
      void message.error(ideError(error))
    } finally {
      setOpening(false)
    }
  }
  const reason =
    query.error instanceof ApiError && (query.error.code === 'CLOUD_IDE_DISABLED' || query.error.status === 403)
      ? ideError(query.error)
      : ideDisabledReason(ide)
  const running = ide?.status === 'running'
  const trigger = (
    <span
      data-testid={`agentenv-cloud-ide-${envId}`}
      className={['inline-flex', className].filter(Boolean).join(' ')}
      tabIndex={reason ? 0 : undefined}
    >
      <Button
        type="default"
        size="small"
        className={className}
        icon={<Code2 size={13} aria-hidden />}
        disabled={Boolean(reason) || query.isLoading}
        aria-busy={query.isLoading}
      >
        {msg('云端 IDE')}
        {running && !reason ? <span className="ml-1 inline-block size-1.5 rounded-full bg-online" aria-hidden /> : null}
      </Button>
    </span>
  )
  if (reason) {
    const legacy = isLegacyWorkspaceReason(reason, msg)
    return (
      <Tooltip
        title={
          legacy && onCreateManaged ? (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span>{reason}</span>
              <button
                type="button"
                className="bg-transparent text-brand-fg border-0 p-0 cursor-pointer underline underline-offset-2"
                onClick={onCreateManaged}
              >
                {msg('新建托管工作环境')}
              </button>
            </span>
          ) : (
            reason
          )
        }
      >
        {trigger}
      </Tooltip>
    )
  }

  const labels = {
    stopped: msg('未启动'),
    starting: msg('启动中'),
    running: msg('运行中'),
    stopping: msg('停止中'),
    failed: msg('启动失败'),
  }
  const busy = change.isPending || opening || query.isError
  const blocked = busy || ide?.qa_locked || (!ide?.same_origin_allowed && !ide?.subdomain_url)
  const workspaceBusy = typeof ide?.workspace_busy === 'boolean' ? ide.workspace_busy : ide?.workspace_busy?.busy
  const usage = usageQuery.data
  const cleanupBusy = cleanup.isPending || !workspaceUsageSupported || typeof api.cleanupWorkspaceCache !== 'function'
  return (
    <>
      {holder}
      <Popover
        trigger="click"
        placement="bottomRight"
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next && query.isStale) void query.refetch()
        }}
        title={
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate" title={name}>
              VS Code · {name}
            </span>
            <Button
              type="text"
              size="small"
              aria-label={msg('刷新状态')}
              icon={<RefreshCw size={14} />}
              loading={query.isFetching}
              disabled={change.isPending}
              onClick={() => void query.refetch()}
            />
          </div>
        }
        content={
          <div className="grid w-80 max-w-full gap-2 [overflow-wrap:anywhere]">
            {query.error && <Alert type="error" showIcon title={ideError(query.error)} />}
            {ide && (
              <>
                <div className="flex items-center gap-2">
                  <Tag color={running ? 'success' : ide.status === 'failed' ? 'error' : 'default'}>{labels[ide.status]}</Tag>
                  {running && <span className="text-xs text-ink-weak">{msg('空闲 {{0}} 分钟后自动停止', ide.idle_timeout_minutes)}</span>}
                </div>
                {ide.scheduling_diagnostic && <Alert type="warning" showIcon title={ide.scheduling_diagnostic} />}
                {ide.status === 'failed' && ide.status_message && ide.status_message !== ide.scheduling_diagnostic && (
                  <Alert type="error" title={ide.status_message} />
                )}
                {ide.qa_locked ? (
                  <Alert type="warning" showIcon title={msg('QA 验证锁定中，验证结束后可启动 IDE。')} />
                ) : !ide.same_origin_allowed && !ide.subdomain_url ? (
                  <Alert type="warning" showIcon title={msg('平台未配置云端 IDE 访问方式。')} />
                ) : (
                  (workspaceBusy || taskBusy) && <Alert type="info" showIcon title={msg('AI 任务正在运行，工作区文件会实时同步。')} />
                )}
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-xs text-ink-weak">{msg('资源规格')}</span>
                  <Select
                    size="small"
                    className="min-w-0 flex-1"
                    aria-label={msg('资源规格')}
                    data-testid={`agentenv-cloud-ide-profile-${envId}`}
                    value={selectedProfile}
                    options={profileOptions.map((profile) => ({ value: profile.name, label: profile.label }))}
                    disabled={busy || ide.qa_locked || ide.status === 'stopping'}
                    onChange={(value) => applyProfile(value as IDEProfile)}
                  />
                </div>
                <Space wrap>
                  {running && (
                    <Button
                      type="primary"
                      size="small"
                      icon={<ExternalLink size={13} />}
                      loading={opening}
                      disabled={blocked}
                      onClick={launch}
                    >
                      {msg('打开 VS Code')}
                    </Button>
                  )}
                  {(ide.status === 'stopped' || ide.status === 'failed') && (
                    <Button
                      type="primary"
                      size="small"
                      loading={change.isPending && change.variables?.action === 'start'}
                      disabled={blocked}
                      onClick={() => change.mutate({ action: 'start', profile: selectedProfile })}
                    >
                      {msg('启动 VS Code')}
                    </Button>
                  )}
                  {(running || ide.status === 'starting' || ide.status === 'failed') && (
                    <Button
                      size="small"
                      danger
                      loading={change.isPending && change.variables?.action === 'stop'}
                      disabled={busy}
                      onClick={() =>
                        modal.confirm({
                          title: msg('停止「{{0}}」的云端 IDE？', name),
                          content: msg('将关闭 IDE 终端和预览端口，保留工作区文件、设置和扩展。运行环境中的任务会继续执行。'),
                          okText: msg('确认停止'),
                          okButtonProps: { danger: true },
                          cancelText: msg('取消'),
                          onOk: () => change.mutate({ action: 'stop' }),
                        })
                      }
                    >
                      {msg('停止 IDE')}
                    </Button>
                  )}
                </Space>
              </>
            )}
            <div className="grid gap-1.5 border-t border-line-soft pt-2" data-testid={`agentenv-workspace-usage-${envId}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">{msg('工作区存储')}</span>
                <span className="text-xs text-ink-weak">
                  {usage
                    ? msg('可用 {{0}} / 总计 {{1}}', formatBytes(usage.available_bytes, 'B'), formatBytes(usage.total_bytes, 'B'))
                    : workspaceUsageSupported
                      ? msg('正在读取存储占用…')
                      : '—'}
                </span>
              </div>
              {usage && <Progress percent={workspaceUsagePercent(usage)} showInfo={false} size="small" />}
              {usageQuery.error && <Alert type="error" showIcon title={ideError(usageQuery.error)} />}
              {usage && (
                <>
                  <div className="grid grid-cols-[1fr_auto] gap-x-2 text-xs">
                    <span>{msg('源码 workspace')}</span>
                    <span>{formatBytes(usage.workspace_bytes, 'B')}</span>
                    <span>{msg('工具链 mise')}</span>
                    <span>{formatBytes(usage.mise_bytes, 'B')}</span>
                    <span>{msg('IDE 配置与扩展 vscode')}</span>
                    <span>{formatBytes(usage.vscode_bytes, 'B')}</span>
                    <span>{msg('可清理包缓存')}</span>
                    <span>{formatBytes(usage.cleanable_bytes, 'B')}</span>
                  </div>
                  {(usage.caches ?? []).filter((cache) => cache.size_bytes > 0 || cache.in_use).length > 0 && (
                    <div className="grid gap-0.5 text-xs">
                      {(usage.caches ?? [])
                        .filter((cache) => cache.size_bytes > 0 || cache.in_use)
                        .map((cache) => (
                          <div key={cache.key} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate" title={cache.path}>
                              {cache.label || cache.key}
                              {cache.in_use ? ` (${msg('使用中')})` : ''}
                            </span>
                            <span className="shrink-0">{formatBytes(cache.size_bytes, 'B')}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </>
              )}
              {cleanupResult && (
                <Alert
                  type={cleanupResult.skipped_keys.length ? 'warning' : 'success'}
                  showIcon
                  title={msg('已释放 {{0}}', formatBytes(cleanupResult.freed_bytes, 'B'))}
                  description={
                    cleanupResult.skipped_keys.length
                      ? msg('以下缓存正在使用，已跳过：{{0}}', cleanupResult.skipped_keys.join('、'))
                      : undefined
                  }
                />
              )}
              <Button size="small" danger loading={cleanup.isPending} disabled={cleanupBusy} onClick={confirmCleanup}>
                {msg('清理包缓存')}
              </Button>
            </div>
            <div className="border-t border-line-soft pt-2">
              <Button
                size="small"
                block
                icon={<Terminal size={13} />}
                onClick={() => {
                  setOpen(false)
                  setProcessesOpen(true)
                }}
              >
                {msg('Runtime 进程')}
              </Button>
            </div>
          </div>
        }
      >
        {trigger}
      </Popover>
      <RuntimeProcessesModal context={context} envId={envId} name={name} open={processesOpen} onClose={() => setProcessesOpen(false)} />
    </>
  )
}
