import { useQuery } from '@tanstack/react-query'
import { Button, Modal } from 'antd'
import { PolicyReader } from './PolicyReader'
import { StateBlock } from './StateBlock'
import type { ApiClient } from '../domain/api'
import type { DiagnosisSeed, PolicyRef } from '../domain/types'
import { classifyFailure } from '../domain/reasons'

interface PolicyDialogProps {
  cluster: string
  policy: PolicyRef
  onClose: () => void
  onInspect: (ref: PolicyRef) => void
  onDiagnose?: (seed: DiagnosisSeed) => void
  onEdit?: () => void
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
  editLabel = '编辑并预览',
  api,
  object,
}: PolicyDialogProps) {
  const { namespace, name } = policy
  const detail = useQuery({
    queryKey: ['netmgmt', 'policy-detail', cluster, namespace, name],
    enabled: Boolean(api),
    queryFn: ({ signal }) => api!.getPolicy(cluster, namespace, name, signal),
    gcTime: 0,
    retry: false,
  })
  const current = object ?? detail.data?.object
  return (
    <Modal
      open
      onCancel={onClose}
      title={
        <span className="block break-all pr-6">
          {namespace} / {name}
        </span>
      }
      width="min(860px,96vw)"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>关闭</Button>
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
        emptyText="当前清单中未找到该策略，请刷新后重试"
        minHeight={160}
      >
        {current ? (
          <PolicyReader
            key={namespace + '/' + name}
            object={current}
            cluster={cluster}
            namespace={namespace}
            onInspect={onInspect}
            onDiagnose={onDiagnose}
          />
        ) : null}
      </StateBlock>
    </Modal>
  )
}
