import { useMessage } from '@/shell/i18n/messages'
import { useState } from 'react'
import { Alert, InputNumber, Modal, Select } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { resourceApi } from '@/api/resource'
import type { KubeResource } from '@/types/api'
import { objectIdentity, podImpact, validReplicas } from '@/domain/resource-actions'
import { podContainerRows } from '@/domain/pod-containers'

type Target = { cluster: string; namespace: string; kind: string; item: KubeResource }

export function DeleteImpact({ cluster, namespace, kind, item }: Target) {
  const msg = useMessage()

  const claim = kind === 'PersistentVolumeClaim'
  const users = useQuery({
    queryKey: ['claim-delete-impact', cluster, namespace, item.metadata.name],
    queryFn: () => resourceApi.pvcPods(cluster, namespace, item.metadata.name),
    enabled: claim,
    staleTime: 0,
    retry: false,
  })
  return (
    <div className="my-2 [overflow-wrap:anywhere]">
      <strong>{objectIdentity(cluster, namespace, kind, item)}</strong>
      {claim ? (
        <div>
          {users.isFetching
            ? msg('正在核对挂载 Pod…')
            : users.isError
              ? msg('无法确认挂载情况，请先检查使用方。')
              : msg('使用此卷的 Pod ·') + ' ' + (users.data?.pods?.map((pod) => pod.metadata.name).join(msg('、')) || msg('未发现'))}
        </div>
      ) : null}
      {kind === 'Pod' ? <div>{podImpact(item)}</div> : null}
    </div>
  )
}
export function ScaleDialog({
  cluster,
  namespace,
  kind,
  item,
  saving,
  onClose,
  onSubmit,
}: Target & { saving: boolean; onClose: () => void; onSubmit: (n: number) => void }) {
  const msg = useMessage()

  const [replicas, setReplicas] = useState<number | null>(Number(item.spec?.replicas ?? 1))
  const [confirm, holder] = Modal.useModal()
  const submit = () => {
    if (!validReplicas(replicas) || saving) return
    if (replicas === 0)
      confirm.confirm({
        title: msg('确认停止全部副本？'),
        content: objectIdentity(cluster, namespace, kind, item) + (' ' + msg('的服务将停止，直到再次扩容。')),
        okText: msg('停止全部副本'),
        okButtonProps: { danger: true },
        cancelText: msg('继续编辑'),
        onOk: () => onSubmit(0),
      })
    else onSubmit(replicas)
  }
  return (
    <Modal
      open
      title={msg('调整副本数')}
      okText={msg('确认调整')}
      cancelText={msg('取消')}
      confirmLoading={saving}
      okButtonProps={{ disabled: !validReplicas(replicas) }}
      onCancel={onClose}
      onOk={submit}
    >
      {holder}
      <p className="[overflow-wrap:anywhere]">{objectIdentity(cluster, namespace, kind, item)}</p>
      <label>
        {msg('期望副本数')} <InputNumber min={0} max={1000} value={replicas} onChange={setReplicas} />
      </label>
      {!validReplicas(replicas) ? (
        <Alert type="error" message={msg('请填写 0 到 1000 的整数')} />
      ) : replicas === 0 ? (
        <Alert type="warning" message={msg('缩至零会停止此应用的全部副本。')} />
      ) : null}
    </Modal>
  )
}

export function TerminalDialog({
  item,
  cluster,
  namespace,
  preferred,
  onClose,
  onConnect,
}: Omit<Target, 'kind'> & { preferred?: string; onClose: () => void; onConnect: (name: string) => void }) {
  const msg = useMessage()

  const choices = podContainerRows(item).filter((row) => row.state === 'Running' || row.state === 'Unknown')
  const [name, setName] = useState(
    choices.find((row) => row.name === preferred)?.name ||
      choices.find((row) => row.kind === '业务' && row.state === 'Running')?.name ||
      choices[0]?.name,
  )
  return (
    <Modal
      open
      title={msg('连接容器终端')}
      okText={msg('连接')}
      cancelText={msg('取消')}
      onCancel={onClose}
      okButtonProps={{ disabled: !name }}
      onOk={() => {
        if (name) {
          onConnect(name)
          onClose()
        }
      }}
    >
      <p>{objectIdentity(cluster, namespace, 'Pod', item)}</p>
      {choices.length ? (
        <Select
          className="w-full"
          aria-label={msg('连接容器')}
          value={name}
          onChange={setName}
          options={choices.map((row) => ({ label: msg(row.kind) + ' · ' + row.name + ' · ' + row.state, value: row.name }))}
        />
      ) : (
        <Alert type="warning" message={msg('没有可连接的容器，请先检查 Pod 状态。')} />
      )}
    </Modal>
  )
}
