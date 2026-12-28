import { msg, useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Button, Modal } from 'antd'
import { PolicyReader } from './PolicyReader'
import { StateBlock } from './StateBlock'
import type { ApiClient } from '../domain/api'
import type { DiagnosisSeed, PolicyRef } from '../domain/types'
import { classifyFailure } from '../domain/reasons'
import { groupWorkloads, summarizeAccess } from '../domain/inventory'
import { summarizePolicy } from '../domain/policy-reader'
import { AccessPath } from './AccessPath'

interface PolicyDialogProps {
  cluster: string
  policy: PolicyRef
  onClose: () => void
  onInspect: (ref: PolicyRef) => void
  onDiagnose?: (seed: DiagnosisSeed) => void
  onEdit?: () => void
  onDelete?: () => void
  editLabel?: string
  api?: ApiClient
  object?: Record<string, unknown>
}

export function PolicyDialog({
  cluster,
  policy,
  onClose,
  onInspect,
  onDiagnose,
  onEdit,
  onDelete,
  editLabel = msg('编辑并预览'),
  api,
  object,
}: PolicyDialogProps) {
  const msg = useMessage()

  const { namespace, name } = policy
  const detail = useQuery({
    queryKey: ['netmgmt', 'policy-detail', cluster, namespace, name],
    enabled: Boolean(api),
    queryFn: ({ signal }) => api!.getPolicy(cluster, namespace, name, signal),
    gcTime: 0,
    retry: false,
  })
  const current = object ?? detail.data?.object
  const workloads = useQuery({
    queryKey: ['netmgmt', 'workloads', cluster, namespace],
    queryFn: ({ signal }) => api!.listWorkloads(cluster, { scope: 'namespace', namespace }, signal),
    enabled: Boolean(api && onDiagnose),
    staleTime: 30000,
    retry: false,
  })
  const paths =
    current && onDiagnose && workloads.data
      ? summarizeAccess(
          {
            ...policy,
            uid: detail.data?.targetUID ?? '',
            resourceVersion: detail.data?.targetResourceVersion ?? '',
            spec: current.spec as Record<string, unknown> | undefined,
            ruleSummary: summarizePolicy(current),
          },
          groupWorkloads(workloads.data),
        ).lines.filter((line) => line.seed)
      : []
  return (
    <Modal
      open
      onCancel={onClose}
      title={
        <span className="flex flex-wrap gap-x-1 pr-6 [overflow-wrap:anywhere]">
          <span>{namespace} /</span>
          <span>{name}</span>
        </span>
      }
      width="min(860px,96vw)"
      footer={
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&_.ant-btn]:!px-2">
          {onDelete ? (
            <Button className="mr-auto" danger onClick={onDelete} disabled={!current || detail.isError}>
              {msg('删除并预览')}
            </Button>
          ) : null}
          <Button onClick={onClose}>{msg('关闭')}</Button>
          {onEdit ? (
            <Button type="primary" onClick={onEdit} disabled={!current || detail.isError}>
              {editLabel}
            </Button>
          ) : null}
        </div>
      }
    >
      <StateBlock
        loading={detail.isLoading}
        error={detail.error ? classifyFailure(detail.error) : null}
        onRetry={() => void detail.refetch()}
        empty={!current}
        emptyText={msg('当前清单中未找到该策略，请刷新后重试')}
        minHeight={160}
      >
        {current ? (
          <>
            {paths.length ? (
              <div className="mb-3 grid min-w-0 grid-cols-1 gap-2 rounded-md bg-lane p-3">
                {paths.map((line, i) => (
                  <div key={i} className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                    <AccessPath line={line} />
                    <span className="text-xs text-ink-sub">{line.ports.join(' ' + msg('或') + ' ')}</span>
                    <Button className="ml-auto" size="small" onClick={() => onDiagnose?.(line.seed!)}>
                      {msg('检查此连接')}
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
            <PolicyReader
              api={api}
              key={namespace + '/' + name}
              object={current}
              cluster={cluster}
              namespace={namespace}
              onInspect={onInspect}
              onDiagnose={onDiagnose}
            />
          </>
        ) : null}
      </StateBlock>
    </Modal>
  )
}
