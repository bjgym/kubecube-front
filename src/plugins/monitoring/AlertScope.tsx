import { useQuery } from '@tanstack/react-query'
import { Modal, Select } from 'antd'
import { Fragment, useState, type ReactNode } from 'react'
import { clusterApi } from '@/api/cluster'
import { alertNamespace, alertNamespaceHint, projectNamespaceOf } from '@/domain/alert-namespace'
import { clusterTargetOption } from '@/domain/cluster-target'
import { ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { useScopeState } from '@/shell/scope-service'

export interface AlertTarget {
  cluster: string
  namespace: string
  description: string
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
  const scope = useScopeState()
  const [selection, setSelection] = useState('')
  const showPicker = platform && clusterName === undefined
  const clusters = useQuery({
    queryKey: ['alert-clusters'],
    queryFn: () => clusterApi.list({ prune: true }),
    enabled: showPicker,
  })
  if (!platform) {
    if (scope.error) return <ErrorState title="告警范围加载失败" description={scope.error} />
    if (!scope.initialized || scope.loading) return <LoadingState text="正在加载告警范围" />
  }
  const cluster = platform
    ? (clusterName ?? (selection || scope.cluster || scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''))
    : scope.cluster
  const project = scope.projects.find((item) => item.metadata.name === scope.project)
  const namespace = alertNamespace({ platform, projectNamespace: projectNamespaceOf(project), namespace: scope.namespace })
  if (!showPicker && (!cluster || !namespace)) return <ErrorState title="请先选择可用的集群和项目" tone="warning" />
  const projectLabel = !platform && scope.project ? ` · 项目 ${scope.project}` : ''
  const description = `集群 ${cluster || '未选择'}${projectLabel} · ${alertNamespaceHint(namespace, platform)}`
  const clusterSelector = showPicker ? (
    <Select
      className="min-w-[190px]"
      value={cluster || undefined}
      placeholder="选择集群"
      options={(clusters.data?.items || []).map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
      onChange={setSelection}
      popupMatchSelectWidth={false}
    />
  ) : null

  // A switch must discard any open confirmation, form or editor draft, even
  // when both clusters have an object with the same name.
  const key = [platform ? 'platform' : `${scope.tenant}/${scope.project}`, cluster, namespace].join('/')
  return <Fragment key={key}>{children({ cluster, namespace, description, clusterSelector })}</Fragment>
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
  return (
    <Modal
      open={Boolean(name)}
      title={title}
      okText="确认删除"
      okButtonProps={{ danger: true }}
      cancelText="取消"
      confirmLoading={pending}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <p>{target.description}</p>
      <p>确认删除“{name}”吗？</p>
    </Modal>
  )
}
