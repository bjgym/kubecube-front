import { useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Alert, Form, Modal, Segmented } from 'antd'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getAIEnvironmentOptions } from '@/api/agent-environment'
import { AIEnvironmentForm, type AIEnvironmentFormStatus } from './AIEnvironmentDialog'

export type CreateEnvironmentMode = 'quick' | 'custom'

export function CreateEnvironmentDialog({
  open,
  cluster,
  namespaces,
  namespace,
  onNamespaceChange,
  onClose,
  onCustomSubmit,
  customPending = false,
  customContent,
  onModeChange,
}: {
  open: boolean
  cluster: string
  namespaces: string[]
  namespace: string
  onNamespaceChange: (namespace: string) => void
  onClose: () => void
  onCustomSubmit: () => void
  customPending?: boolean
  customContent: ReactNode
  onModeChange?: (mode: CreateEnvironmentMode) => void
}) {
  const msg = useMessage()
  const [manualMode, setManualMode] = useState(false)
  const [modeChoice, setModeChoice] = useState<CreateEnvironmentMode>('quick')
  const [quickForm] = Form.useForm()
  const [quickStatus, setQuickStatus] = useState<AIEnvironmentFormStatus>({ canSubmit: false, pending: false })
  const probe = useQuery({
    queryKey: ['agentenv', 'ai-environment-options', cluster, namespace],
    queryFn: ({ signal }) => getAIEnvironmentOptions({ cluster, namespace }, signal),
    enabled: open && Boolean(cluster && namespace),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const probeLoading = Boolean(cluster && namespace) && probe.isLoading
  const enabledTemplate = Boolean(probe.data?.templates?.some((item) => !item.disabled_reason))
  const modelCount = probe.data?.models?.length ?? 0
  const probeAvailable = probe.isSuccess && enabledTemplate && modelCount > 0
  const probeUnavailable = Boolean(cluster && namespace) && !probe.isLoading && !probeAvailable
  const autoMode: CreateEnvironmentMode = namespaces.length ? (probeLoading || probeAvailable ? 'quick' : 'custom') : 'custom'
  const mode = manualMode ? modeChoice : autoMode
  const modeChangeRef = useRef(onModeChange)
  useEffect(() => {
    modeChangeRef.current = onModeChange
  }, [onModeChange])

  useEffect(() => {
    modeChangeRef.current?.(mode)
  }, [mode])

  return (
    <Modal
      open={open}
      title={msg('新建工作环境')}
      width={680}
      styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
      destroyOnHidden
      onCancel={onClose}
      onOk={() => {
        if (mode === 'quick') quickForm.submit()
        else onCustomSubmit()
      }}
      okText={mode === 'quick' ? msg('创建') : msg('创建并编排')}
      cancelText={msg('取消')}
      confirmLoading={mode === 'quick' ? quickStatus.pending : customPending}
      okButtonProps={{ disabled: mode === 'quick' ? !quickStatus.canSubmit : false }}
      data-test="create-environment-dialog"
    >
      <div className="grid gap-3">
        <Segmented
          value={mode}
          options={[
            { label: msg('快速创建（推荐）'), value: 'quick' },
            { label: msg('自定义配置'), value: 'custom' },
          ]}
          onChange={(value) => {
            setManualMode(true)
            setModeChoice(value as CreateEnvironmentMode)
          }}
        />
        <div className="text-xs text-ink-weak">
          {mode === 'quick'
            ? msg('内置 AI 工作台 + 伴生 VS Code + 自动托管工作区，支持随时停用与重启')
            : msg('完整配置资源组、隔离方式、多 Git 仓库、中间件与凭据密钥')}
        </div>
        {probeUnavailable ? (
          <Alert type="info" showIcon title={msg('当前空间未开通托管工作区隔离池（或暂无可用默认模型），已自动切换为自定义配置。')} />
        ) : null}
        {mode === 'quick' ? (
          <AIEnvironmentForm
            cluster={cluster}
            namespaces={namespaces}
            namespace={namespace}
            onNamespaceChange={onNamespaceChange}
            onClose={onClose}
            form={quickForm}
            onStatusChange={setQuickStatus}
          />
        ) : (
          customContent
        )}
      </div>
    </Modal>
  )
}
