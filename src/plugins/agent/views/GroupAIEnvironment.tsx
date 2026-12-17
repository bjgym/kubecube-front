import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Radio, Select, Spin, Typography, message } from 'antd'
import { MessageSquare, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  createAIEnvironment,
  deleteAIEnvironment,
  getAIEnvironmentOptions,
  listAIEnvironments,
  renewAIEnvironment,
  retryAIEnvironment,
  stopAIEnvironment,
  type AIEnvironmentState,
} from '@/api/agent-environment'
import { useFeatureState } from '@/shell/feature-service'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { StatusBadge, type Tone } from '@/shell/components/feedback.tsx'
import type { ResourceGroup } from '@/types/agent'
import { GroupAIWorkbench } from './GroupAIWorkbench'
import { userFacingError } from '../../shared'

const stateLabel: Record<AIEnvironmentState, string> = {
  preparing: '准备中',
  ready: '可用',
  failed: '失败',
  stopped: '已停用',
}

const stateTone: Record<AIEnvironmentState, Tone> = {
  preparing: 'warning',
  ready: 'success',
  failed: 'danger',
  stopped: 'neutral',
}

const presetLabel: Record<string, string> = {
  analyze: '只读分析',
  sandbox: '试用副本试改',
}

const presetDescription: Record<string, string> = {
  analyze: 'AI 可以查看本应用的资源、日志和事件，不能修改。',
  sandbox: 'AI 可在隔离的试用副本中修改、验证和运行命令，不会改动正式环境。',
}

function formatExpiry(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

const durationChoices = [
  { minutes: 30, label: '30 分钟' },
  { minutes: 60, label: '1 小时' },
  { minutes: 120, label: '2 小时' },
  { minutes: 240, label: '4 小时' },
  { minutes: 480, label: '8 小时' },
]

/**
 * The resource group's one AI working environment. The page offers only what
 * the AI may do and for how long; where it runs, which template it uses and
 * how its session is minted stay behind the platform.
 */
export function GroupAIEnvironment({
  group,
  cluster,
  restricted = false,
}: {
  group: ResourceGroup
  cluster: string
  restricted?: boolean
}) {
  const features = useFeatureState()
  const enabled = Boolean(features.features.agentenv) && import.meta.env.VITE_USE_MOCK !== 'true'
  const queryClient = useQueryClient()
  const groupUID = group.metadata.uid || group.status?.groupUID || ''
  const namespace = group.metadata.namespace || ''
  const groupCluster = group.spec.cluster || cluster
  const recordKey = ['agent', 'ai-environment', groupUID] as const
  const optionsKey = ['agent', 'ai-environment-options', groupCluster, namespace, group.metadata.name, groupUID] as const

  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState('analyze')
  const [ttlSeconds, setTtlSeconds] = useState<number | undefined>(undefined)
  const [workbenchOpen, setWorkbenchOpen] = useState(false)

  const record = useQuery({
    queryKey: recordKey,
    queryFn: ({ signal }) => listAIEnvironments(groupUID, signal).then((items) => items[0] ?? null),
    enabled: enabled && Boolean(groupUID),
    refetchInterval: (query) => (query.state.data?.state === 'preparing' ? 3000 : false),
  })
  const options = useQuery({
    queryKey: optionsKey,
    queryFn: ({ signal }) =>
      getAIEnvironmentOptions({ cluster: groupCluster, namespace, name: group.metadata.name, uid: groupUID }, signal),
    enabled: enabled && open && Boolean(groupUID && namespace && group.metadata.name),
    staleTime: 30_000,
  })
  const optionsData = options.data
  const maxSeconds = optionsData?.maxTTLSeconds || 8 * 3600
  const defaultSeconds = optionsData?.defaultTTLSeconds || 2 * 3600
  const choices = useMemo(() => {
    const allowed = durationChoices.filter((choice) => choice.minutes * 60 <= maxSeconds)
    return allowed.length
      ? allowed
      : [{ minutes: Math.max(1, Math.floor(maxSeconds / 60)), label: `${Math.max(1, Math.floor(maxSeconds / 60))} 分钟` }]
  }, [maxSeconds])
  const sandboxOption = optionsData?.presets?.find((item) => item.name === 'sandbox')
  const sandboxAvailable = !restricted && sandboxOption?.available !== false
  const initialDuration = useMemo(() => {
    if (ttlSeconds !== undefined) return ttlSeconds
    const preferred = choices.find((choice) => choice.minutes * 60 >= defaultSeconds) || choices[choices.length - 1]
    return preferred ? preferred.minutes * 60 : defaultSeconds
  }, [choices, defaultSeconds, ttlSeconds])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: recordKey })
  }
  const create = useMutation({
    mutationFn: () => {
      const existing = record.data
      const replace = existing?.state === 'preparing' || existing?.state === 'ready' || existing?.state === 'failed'
      return createAIEnvironment({
        group: { cluster: groupCluster, namespace, name: group.metadata.name, uid: groupUID },
        preset,
        ttlSeconds: initialDuration,
        replace,
      })
    },
    onSuccess: () => {
      setOpen(false)
      setTtlSeconds(undefined)
      invalidate()
      void message.success('正在准备 AI 工作环境')
    },
    onError: (error) => {
      void message.error(userFacingError(error))
    },
  })
  const stop = useMutation({
    mutationFn: () => stopAIEnvironment(groupUID),
    onSuccess: () => {
      invalidate()
      void message.success('已停用 AI 工作环境')
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const retry = useMutation({
    mutationFn: () => retryAIEnvironment(groupUID),
    onSuccess: () => {
      invalidate()
      void message.success('正在重试准备 AI 工作环境')
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const renew = useMutation({
    mutationFn: () => renewAIEnvironment(groupUID, current?.ttl_seconds || 7200),
    onSuccess: () => {
      invalidate()
      void message.success('正在续期 AI 工作环境')
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const remove = useMutation({
    mutationFn: () => deleteAIEnvironment(groupUID),
    onSuccess: () => {
      setOpen(false)
      invalidate()
      void message.success('已移除 AI 工作环境')
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  if (!enabled) return null

  const current = record.data || null
  const active = current?.state === 'preparing' || current?.state === 'ready'
  const busy = stop.isPending || retry.isPending || renew.isPending || remove.isPending
  const openWizard = () => {
    const sandboxReady = !restricted && optionsData?.presets?.find((item) => item.name === 'sandbox')?.available !== false
    setPreset(current?.preset === 'sandbox' && sandboxReady ? 'sandbox' : 'analyze')
    setTtlSeconds(undefined)
    setOpen(true)
  }

  return (
    <Panel className="mb-4">
      <PanelBody>
        <Section
          title="AI 工作环境"
          description="为这个应用准备一个给 AI 使用的工作环境。你只需要选择 AI 能做什么以及用多久，其余由平台准备。"
          extra={
            current ? (
              <Button icon={<RefreshCw size={14} />} loading={record.isFetching} onClick={() => void record.refetch()}>
                刷新
              </Button>
            ) : null
          }
        >
          {record.isLoading ? (
            <div className="flex items-center gap-2 py-2 text-ink-weak">
              <Spin size="small" /> 正在读取 AI 工作环境…
            </div>
          ) : null}
          {record.isError ? (
            <Alert
              type="warning"
              showIcon
              title="暂时无法读取 AI 工作环境"
              description={userFacingError(record.error)}
              action={
                <Button size="small" onClick={() => void record.refetch()}>
                  重试
                </Button>
              }
            />
          ) : null}
          {current ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={stateTone[current.state]}>{stateLabel[current.state] || current.state}</StatusBadge>
                <Typography.Text strong>{presetLabel[current.preset] || current.preset}</Typography.Text>
                {current.expires_at ? (
                  <Typography.Text type="secondary">有效期至 {formatExpiry(current.expires_at)}</Typography.Text>
                ) : null}
                {current.owner_user ? <Typography.Text type="secondary">授权人：{current.owner_user}</Typography.Text> : null}
              </div>
              {current.state === 'preparing' ? (
                <Typography.Text type="secondary">
                  平台正在授权 AI 并准备试用副本，通常需要一两分钟，完成后会自动变为“可用”。
                </Typography.Text>
              ) : null}
              {current.state === 'failed' && current.failure_reason ? (
                <Alert
                  type="error"
                  showIcon
                  title="AI 工作环境准备失败"
                  description={current.failure_reason}
                  action={
                    <Button size="small" loading={retry.isPending} disabled={busy} onClick={() => retry.mutate()}>
                      重试
                    </Button>
                  }
                />
              ) : null}
              {current.state === 'stopped' ? (
                <Typography.Text type="secondary">AI 工作环境已停用，重新创建后会获得新的授权。</Typography.Text>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {current.state === 'ready' ? (
                  <Button type="primary" icon={<MessageSquare size={14} />} onClick={() => setWorkbenchOpen(true)}>
                    打开 AI 工作台
                  </Button>
                ) : null}
                {current.state !== 'preparing' && (!active || current.state === 'failed' || current.state === 'stopped') ? (
                  <Button type="primary" icon={<Sparkles size={14} />} loading={create.isPending} onClick={openWizard}>
                    {current.state === 'stopped' ? '重新创建' : current.state === 'failed' ? '重新创建' : '为 AI 准备工作环境'}
                  </Button>
                ) : current.state === 'ready' ? (
                  <Button icon={<Sparkles size={14} />} onClick={openWizard}>
                    重新创建
                  </Button>
                ) : null}
                {current.state === 'ready' ? (
                  <Button loading={stop.isPending} disabled={busy} onClick={() => stop.mutate()}>
                    停用
                  </Button>
                ) : null}
                {current.state === 'ready' ? (
                  <Button
                    loading={renew.isPending}
                    disabled={busy}
                    onClick={() => {
                      Modal.confirm({
                        title: '续期 AI 工作环境',
                        content: '续期会重新准备运行环境并更换授权，进行中的任务会中断，请稍后重新发起。',
                        okText: '续期',
                        cancelText: '取消',
                        onOk: () => renew.mutateAsync(),
                      })
                    }}
                  >
                    续期
                  </Button>
                ) : null}
                <Button
                  danger
                  icon={<Trash2 size={14} />}
                  loading={remove.isPending}
                  disabled={busy || current.state === 'preparing'}
                  onClick={() => {
                    Modal.confirm({
                      title: '移除 AI 工作环境',
                      content: `移除后将停用 AI 对这个应用的访问，并回收运行环境。`,
                      okText: '移除',
                      okButtonProps: { danger: true },
                      cancelText: '取消',
                      onOk: () => remove.mutateAsync(),
                    })
                  }}
                >
                  移除
                </Button>
              </div>
            </div>
          ) : record.isSuccess ? (
            <div className="flex flex-col gap-3">
              <Typography.Text type="secondary">这个应用还没有 AI 工作环境。创建后，AI 只能在下方授权的范围内工作。</Typography.Text>
              <div>
                <Button type="primary" icon={<Sparkles size={14} />} onClick={openWizard}>
                  为 AI 准备工作环境
                </Button>
              </div>
            </div>
          ) : null}
        </Section>
      </PanelBody>

      <Modal
        open={open}
        title={active ? '重新创建 AI 工作环境' : '为 AI 准备工作环境'}
        onCancel={() => setOpen(false)}
        onOk={() => create.mutate()}
        okText={active ? '替换现有环境' : '创建'}
        cancelText="取消"
        confirmLoading={create.isPending}
        okButtonProps={{ disabled: !groupUID || !namespace || !group.metadata.name || options.isLoading || options.isError }}
        width={620}
      >
        <div className="flex flex-col gap-4">
          {options.isError ? (
            <Alert type="error" showIcon title="无法读取可用的能力选项" description={userFacingError(options.error)} />
          ) : null}
          <div>
            <Typography.Text strong>AI 能做什么</Typography.Text>
            <Radio.Group
              className="mt-2 flex w-full"
              value={preset}
              onChange={(event) => setPreset(String(event.target.value))}
              disabled={options.isLoading || options.isError}
            >
              <div className="flex w-full flex-col gap-2">
                <Radio value="analyze" className="m-0 rounded-lg border border-line-soft px-3 py-2">
                  <div>
                    <div className="font-medium">{presetLabel.analyze}</div>
                    <div className="text-xs text-ink-weak">{presetDescription.analyze}</div>
                  </div>
                </Radio>
                <Radio value="sandbox" disabled={!sandboxAvailable} className="m-0 rounded-lg border border-line-soft px-3 py-2">
                  <div>
                    <div className="font-medium">{presetLabel.sandbox}</div>
                    <div className="text-xs text-ink-weak">
                      {sandboxAvailable ? presetDescription.sandbox : '这个应用不支持试用副本，只能选择只读分析。'}
                    </div>
                  </div>
                </Radio>
              </div>
            </Radio.Group>
          </div>
          <div>
            <Typography.Text strong>用多久</Typography.Text>
            <Select
              className="mt-2 w-full"
              value={initialDuration}
              onChange={(value: number) => setTtlSeconds(value)}
              disabled={options.isLoading || options.isError}
              options={choices.map((choice) => ({ value: choice.minutes * 60, label: choice.label }))}
            />
          </div>
          <Typography.Text type="secondary">
            AI 将以你的身份在授权范围内工作；修改只发生在隔离的试用副本中，不会改动正式环境。续期或停用会重新签发或撤销授权。
          </Typography.Text>
        </div>
      </Modal>
      {current?.state === 'ready' ? (
        <GroupAIWorkbench groupUID={groupUID} open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
      ) : null}
    </Panel>
  )
}
