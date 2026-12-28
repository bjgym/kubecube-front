import { useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Button, Dropdown, Modal, Select, Tooltip } from 'antd'
import { Info, MoreHorizontal } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { clusterApi } from '@/api/cluster'
import { alertNamespace, alertNamespaceHint, projectNamespaceOf } from '@/domain/alert-namespace'
import { clusterTargetOption } from '@/domain/cluster-target'
import { ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { useScopeState } from '@/shell/scope-service'

export interface AlertTarget {
  cluster: string
  namespace: string
  context: ReactNode
  description: ReactNode
  refreshing: boolean
  clusterSelector?: ReactNode
}

// Only platform lists have their own picker. Project pages must follow the
// shell's committed cluster and resolve the project's monitoring namespace.
export function AlertScope({
  platform,
  clusterName,
  children,
}: {
  platform: boolean
  clusterName?: string
  children: (target: AlertTarget) => ReactNode
}) {
  const msg = useMessage()

  const scope = useScopeState()
  const [selection, setSelection] = useState('')
  const showPicker = platform && clusterName === undefined
  const clusters = useQuery({
    queryKey: ['alert-clusters'],
    queryFn: () => clusterApi.list({ prune: true }),
    enabled: showPicker,
  })
  if (!platform) {
    if (scope.error) return <ErrorState title={msg('告警范围加载失败')} description={scope.error} />
    if (!scope.initialized) return <LoadingState text={msg('正在加载告警范围')} />
  }
  const cluster = platform
    ? (clusterName ?? (selection || scope.cluster || scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''))
    : scope.cluster
  const project = scope.projects.find((item) => item.metadata.name === scope.project)
  const projectNamespace = projectNamespaceOf(project)
  const fallback = !platform && !projectNamespace
  const namespace = alertNamespace({ platform, projectNamespace, namespace: scope.namespace })
  if (!showPicker && (!cluster || !namespace)) return <ErrorState title={msg('请先选择可用的集群和项目')} tone="warning" />
  const context = (
    <>
      {msg('集群')} {cluster || msg('未选择')}
      {!platform && scope.project ? (
        <span className="max-sm:block">
          <span className="max-sm:hidden"> · </span>
          {msg('项目')} {scope.project}
        </span>
      ) : null}
    </>
  )
  const description = (
    <span className="[overflow-wrap:anywhere]">
      {context}
      <span className="max-sm:block">
        <span className="max-sm:hidden"> · </span>
        {msg('命名空间')} {namespace}
        <span className={fallback ? undefined : 'whitespace-nowrap'}>
          {msg('（')}
          {platform ? msg('平台固定空间') : fallback ? msg('项目空间不可用，已回退到当前空间，仅在此空间读写') : msg('项目共享空间')}
          {msg('）')}
          <Tooltip title={alertNamespaceHint(namespace, platform, fallback)} trigger={['hover', 'focus', 'click']}>
            <Button type="text" size="small" aria-label={msg('告警范围说明')} icon={<Info size={14} />} />
          </Tooltip>
        </span>
      </span>
    </span>
  )
  const clusterSelector = showPicker ? (
    <Select
      className="w-[190px] max-w-full"
      aria-label={msg('选择告警集群')}
      value={cluster || undefined}
      placeholder={msg('选择集群')}
      options={(clusters.data?.items || []).map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
      onChange={setSelection}
      popupMatchSelectWidth={false}
    />
  ) : null

  // Refreshing the same target must not unmount a draft. Pause reads and
  // writes while the service resolves the scope, then remount on a real switch.
  const refreshing = !platform && scope.loading
  const key = [platform ? 'platform' : `${scope.tenant}/${scope.project}`, cluster, namespace].join('/')
  return <Fragment key={key}>{children({ cluster, namespace, context, description, refreshing, clusterSelector })}</Fragment>
}

// Ant's empty table cell centres all text, and the retry action crowds out the error on phones.
export function AlertListFailure({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <ErrorState
      className="text-left [overflow-wrap:anywhere] max-sm:[&_.ant-alert]:flex-wrap max-sm:[&_.ant-alert]:gap-y-2 max-sm:[&_.ant-alert]:!p-3 max-sm:[&_.ant-alert-actions]:basis-full max-sm:[&_.ant-alert-actions]:!ms-0 max-sm:[&_.ant-alert-actions]:text-right"
      title={title}
      description={description}
      onRetry={onRetry}
    />
  )
}

export function CompactAlertRow({
  name,
  disabled,
  onEdit,
  onDelete,
  children,
}: {
  name: string
  disabled: boolean
  onEdit: () => void
  onDelete: () => void
  children: ReactNode
}) {
  const msg = useMessage()

  return (
    <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-2">
        <Button type="link" className="min-w-0 !h-auto !p-0 !whitespace-normal" onClick={onEdit} disabled={disabled}>
          <strong className="text-left">{name}</strong>
        </Button>
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              { key: 'edit', label: msg('编辑'), onClick: onEdit },
              { key: 'delete', label: msg('删除'), danger: true, onClick: onDelete },
            ],
          }}
        >
          <Button type="text" icon={<MoreHorizontal size={18} />} aria-label={msg('{{0}} 更多操作', name)} className="shrink-0" />
        </Dropdown>
      </div>
      {children}
    </div>
  )
}

export function AlertDeleteDialog({
  title,
  target,
  name,
  pending,
  onCancel,
  onConfirm,
}: {
  title: string
  target: AlertTarget
  name?: string
  pending: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const msg = useMessage()

  return (
    <Modal
      open={Boolean(name)}
      title={title}
      okText={msg('确认删除')}
      okButtonProps={{ danger: true, disabled: target.refreshing }}
      cancelText={msg('取消')}
      confirmLoading={pending}
      onCancel={onCancel}
      onOk={() => {
        if (!target.refreshing) onConfirm()
      }}
    >
      <div className="grid gap-2 [overflow-wrap:anywhere]">
        <div>
          {msg('确认删除“')}
          <strong>{name}</strong>
          {msg('”吗？')}
        </div>
        <div className="text-ink-weak">
          <div>{target.context}</div>
          <div>
            {msg('命名空间')} {target.namespace}
          </div>
        </div>
      </div>
    </Modal>
  )
}
