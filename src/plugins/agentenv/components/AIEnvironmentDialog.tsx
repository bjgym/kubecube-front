import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Radio, Select, Spin, Typography, message } from 'antd'
import { useMemo, useState } from 'react'
import { createAIEnvironment, getAIEnvironmentOptions, listAIEnvironments, type AIEnvironmentRecord } from '@/api/agent-environment'
import type { ResourceGroup } from '@/types/agent'
import {
  AI_ENVIRONMENT_PRESET_DESCRIPTION,
  AI_ENVIRONMENT_PRESET_LABEL,
  aiEnvironmentQueryKey,
  aiEnvironmentTtlChoices,
  UNLIMITED_TTL_SECONDS,
} from '@/domain/agent-environment'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { AGENT_SESSIONS_PATH } from '@/plugins/agent/paths'

export function aiEnvironmentGroupUID(group: ResourceGroup): string {
  return group.metadata.uid || group.status?.groupUID || ''
}

export function aiEnvironmentGroupLabel(group: ResourceGroup): string {
  const name = group.spec.displayName || group.metadata.name
  return `${name}（${group.metadata.namespace || '—'}/${group.metadata.name}）`
}

/**
 * Creates or replaces one resource group's AI working environment. The dialog
 * resolves the platform's presets and lifetime bounds from the selected group,
 * so the operator chooses only what the AI may do and for how long.
 */
export function AIEnvironmentDialog({
  open,
  context,
  groups,
  initialGroupUID,
  lockGroup = false,
  onClose,
  onCreated,
}: {
  open: boolean
  context: AgentEnvContext
  groups: ResourceGroup[]
  /** The row's group when opened from a row; the group picker stays editable otherwise. */
  initialGroupUID?: string
  lockGroup?: boolean
  onClose: () => void
  onCreated: (groupUID: string) => void
}) {
  const queryClient = useQueryClient()
  const [selectedUID, setSelectedUID] = useState(() => initialGroupUID || groups.map(aiEnvironmentGroupUID).find(Boolean) || '')
  const [presetChoice, setPresetChoice] = useState<string | null>(null)
  const [ttlSeconds, setTtlSeconds] = useState<number | undefined>(undefined)

  const selectedGroup = useMemo(
    () =>
      groups.find((group) => {
        const uid = aiEnvironmentGroupUID(group)
        return uid === selectedUID || group.metadata.name === selectedUID
      }),
    [groups, selectedUID],
  )
  const groupUID = selectedGroup ? aiEnvironmentGroupUID(selectedGroup) : ''
  const namespace = selectedGroup?.metadata.namespace || ''
  const groupName = selectedGroup?.metadata.name || ''
  const groupCluster = selectedGroup?.spec.cluster || context.scope.cluster

  const record = useQuery({
    queryKey: aiEnvironmentQueryKey(groupUID),
    queryFn: ({ signal }) => listAIEnvironments(groupUID, signal).then((items) => items[0] ?? null),
    enabled: open && Boolean(groupUID),
    refetchInterval: (query) => (query.state.data?.state === 'preparing' ? 3000 : false),
  })
  const current: AIEnvironmentRecord | null = record.data ?? null
  const options = useQuery({
    queryKey: ['agent', 'ai-environment-options', groupCluster, namespace, groupName, groupUID],
    queryFn: ({ signal }) => getAIEnvironmentOptions({ cluster: groupCluster, namespace, name: groupName, uid: groupUID }, signal),
    enabled: open && Boolean(groupCluster && namespace && groupName && groupUID),
    staleTime: 30_000,
  })
  const optionsData = options.data
  const maxSeconds = optionsData?.maxTTLSeconds || 24 * 3600
  const defaultSeconds = optionsData?.defaultTTLSeconds || 2 * 3600
  const unlimitedAllowed = optionsData?.unlimitedAllowed === true
  const choices = useMemo(() => aiEnvironmentTtlChoices(maxSeconds, unlimitedAllowed), [maxSeconds, unlimitedAllowed])
  const sandboxOption = optionsData?.presets?.find((item) => item.name === 'sandbox')
  const sandboxAvailable = !context.restricted && sandboxOption?.available !== false
  const preset = presetChoice ?? (current?.preset === 'sandbox' && sandboxAvailable ? 'sandbox' : 'analyze')
  const initialDuration = useMemo(() => {
    if (ttlSeconds !== undefined) return ttlSeconds
    const bounded = choices.filter((choice) => choice.seconds > 0)
    const preferred = bounded.find((choice) => choice.seconds >= defaultSeconds) || bounded[bounded.length - 1]
    return preferred ? preferred.seconds : UNLIMITED_TTL_SECONDS
  }, [choices, defaultSeconds, ttlSeconds])

  const active = current?.state === 'preparing' || current?.state === 'ready'
  const create = useMutation({
    mutationFn: () => {
      const replace = current?.state === 'preparing' || current?.state === 'ready' || current?.state === 'failed'
      return createAIEnvironment({
        group: { cluster: groupCluster, namespace, name: groupName, uid: groupUID },
        preset,
        ttlSeconds: initialDuration,
        replace,
      })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(groupUID) })
      void message.success('正在准备 AI 工作环境')
      onCreated(groupUID)
      onClose()
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(groupUID) })
      void message.error(errorMessage(error))
    },
  })

  const preparing = current?.state === 'preparing'
  const cannotSubmit =
    !groupUID ||
    !namespace ||
    !groupName ||
    options.isLoading ||
    options.isError ||
    record.isLoading ||
    record.isError ||
    preparing ||
    current?.state === 'cleanup_pending'

  return (
    <Modal
      open={open}
      title={active ? '重新创建 AI 工作环境' : '为 AI 准备工作环境'}
      onCancel={onClose}
      onOk={() => {
        if (!active && current?.state !== 'failed') {
          create.mutate()
          return
        }
        Modal.confirm({
          title: '确认替换 AI 工作环境？',
          content: `将撤销 ${groupName} 的原授权并回收现有运行环境，正在进行的任务会中断。保留原环境请返回。`,
          okText: '确认替换',
          cancelText: '返回',
          okButtonProps: { danger: true },
          onOk: () => create.mutateAsync(),
        })
      }}
      okText={active ? '替换现有环境' : '创建'}
      cancelText="取消"
      confirmLoading={create.isPending}
      okButtonProps={{ disabled: cannotSubmit }}
      width={620}
      destroyOnHidden
      data-test="ai-environment-dialog"
    >
      <div className="flex flex-col gap-4">
        <div>
          <Typography.Text strong>目标应用</Typography.Text>
          <Select
            className="mt-2 w-full"
            data-test="ai-environment-group"
            value={selectedUID || undefined}
            onChange={(value: string) => {
              setSelectedUID(value)
              setTtlSeconds(undefined)
              setPresetChoice(null)
            }}
            disabled={lockGroup || !groups.length}
            placeholder="选择资源组（应用）"
            options={groups
              .filter((group) => Boolean(aiEnvironmentGroupUID(group)))
              .map((group) => ({
                value: aiEnvironmentGroupUID(group),
                label: aiEnvironmentGroupLabel(group),
              }))}
          />
          <Typography.Text type="secondary" className="mt-1 block text-xs">
            AI 工作环境按资源组（应用）准备；AI 只能在资源组授权的范围内工作，环境本身不属于资源组成员。
          </Typography.Text>
        </div>
        {record.isLoading ? (
          <div className="flex items-center gap-2 text-ink-weak">
            <Spin size="small" /> 正在读取现有 AI 工作环境…
          </div>
        ) : null}
        {record.isError ? (
          <Alert
            type="warning"
            showIcon
            title="暂时无法读取 AI 工作环境"
            description={errorMessage(record.error)}
            action={
              <Button size="small" onClick={() => void record.refetch()}>
                重试
              </Button>
            }
          />
        ) : null}
        {preparing ? <Alert type="info" showIcon title="AI 工作环境正在准备中" description="请等待准备完成后再重新创建或替换。" /> : null}
        {options.isError ? <Alert type="error" showIcon title="无法读取可用的能力选项" description={errorMessage(options.error)} /> : null}
        <div>
          <Typography.Text strong>AI 能做什么</Typography.Text>
          <Radio.Group
            className="mt-2 flex w-full"
            value={preset}
            onChange={(event) => setPresetChoice(String(event.target.value))}
            disabled={options.isLoading || options.isError || preparing}
          >
            <div className="flex w-full flex-col gap-2">
              <Radio value="analyze" className="m-0 rounded-lg border border-line-soft px-3 py-2">
                <div>
                  <div className="font-medium">{AI_ENVIRONMENT_PRESET_LABEL.analyze}</div>
                  <div className="text-xs text-ink-weak">{AI_ENVIRONMENT_PRESET_DESCRIPTION.analyze}</div>
                </div>
              </Radio>
              <Radio value="sandbox" disabled={!sandboxAvailable} className="m-0 rounded-lg border border-line-soft px-3 py-2">
                <div>
                  <div className="font-medium">{AI_ENVIRONMENT_PRESET_LABEL.sandbox}</div>
                  <div className="text-xs text-ink-weak">
                    {sandboxAvailable
                      ? AI_ENVIRONMENT_PRESET_DESCRIPTION.sandbox
                      : context.restricted
                        ? '受限工作空间只支持只读分析。'
                        : '这个应用不支持试用副本，只能选择只读分析。'}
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
            disabled={options.isLoading || options.isError || preparing}
            options={choices.map((choice) => ({ value: choice.seconds, label: choice.label }))}
          />
        </div>
        <Typography.Text type="secondary">
          {groupCluster} / {namespace} / {groupName} · {preset === 'sandbox' ? '仅在隔离试用副本中修改' : '只读分析'} ·{' '}
          {initialDuration < 0 ? '不限时' : initialDuration + ' 秒'}。本次按你的身份授权平台托管的 AI 工作台。个人资源客户端请另行前往
          <a href={AGENT_SESSIONS_PATH}>会话管理</a>签发资源会话。
          {current?.state === 'cleanup_pending' && current.failure_reason}
        </Typography.Text>
      </div>
    </Modal>
  )
}
