import { msg, useMessage } from '@/shell/i18n/messages'
import { Alert, Input, Modal } from 'antd'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { canAccessResource } from '@/api/auth'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { instanceDefinition, preferredVersion, type CrdResource, crdError } from '@/domain/crd-editor'

export function useCrdRights(definition: ResourceDefinition | null) {
  const scope = useScopeState()
  const user = useAuthState().user?.AccountId || ''
  const namespace = definition?.namespaced ? scope.namespace : ''
  const query = useQuery({
    queryKey: ['crd-rights', user, scope.cluster, namespace, definition?.group, definition?.version, definition?.plural],
    enabled: !!(user && scope.cluster && definition && (!definition.namespaced || namespace)),
    queryFn: async () => {
      const rights = await Promise.all(
        (['create', 'update', 'delete'] as const).map((verb) =>
          canAccessResource({
            user,
            cluster: scope.cluster,
            namespace,
            verb,
            resource: definition!.plural,
            apiGroup: definition!.group,
            apiVersion: definition!.version,
          }),
        ),
      )
      return { create: rights[0], update: rights[1], delete: rights[2] }
    },
    retry: false,
    staleTime: 15000,
  })
  const reason = query.isError
    ? msg('无法核对权限，当前仅允许查看。')
    : query.isLoading
      ? msg('正在核对操作权限…')
      : !query.data
        ? msg('请选择目标范围以核对操作权限。')
        : [!query.data.create && msg('创建'), !query.data.update && msg('编辑'), !query.data.delete && msg('删除')]
            .filter(Boolean)
            .join(msg('、'))
  return {
    ...query.data,
    notice: reason && (
      <Alert
        type="info"
        showIcon
        className="mb-2"
        message={query.data ? msg('当前账号无权执行') + reason + msg('操作，其余权限按目标范围核对。') : reason}
      />
    ),
  }
}
export function DeleteCrd({
  crd,
  cluster,
  cancel,
  remove,
}: {
  crd: CrdResource
  cluster: string
  cancel: () => void
  remove: () => Promise<unknown>
}) {
  const msg = useMessage()

  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const definition = instanceDefinition(crd, preferredVersion(crd))
  const count = useQuery({
    queryKey: ['crd-delete-count', cluster, crd.metadata.name, crd.metadata.resourceVersion],
    enabled: !!definition,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const result = await resourceApi.list(
        { ...definition!, namespaced: false },
        { cluster },
        { pageNum: 1, pageSize: 1 },
        { silent: true },
      )
      return result.total ?? (result.metadata?.continue ? null : result.items.length === 0 ? 0 : null)
    },
  })
  return (
    <Modal
      open
      title={msg('删除自定义资源定义')}
      confirmLoading={pending}
      okText={msg('删除定义和全部实例')}
      cancelText={msg('取消')}
      okButtonProps={{ disabled: text !== crd.metadata.name || count.isLoading, danger: true }}
      onCancel={cancel}
      onOk={async () => {
        if (text !== crd.metadata.name || count.isLoading) return
        setPending(true)
        try {
          await remove()
          cancel()
        } catch (reason) {
          setError(crdError(reason))
        } finally {
          setPending(false)
        }
      }}
    >
      <p>
        {msg('集群')} {cluster} · {crd.metadata.name}
      </p>
      <p>{msg('此操作会永久删除该定义和全部版本的实例，包括所有空间中的实例。')}</p>
      <p>
        {count.isLoading
          ? msg('正在核实影响数量…')
          : count.data == null
            ? msg('无法核实实例数量，请先确认影响范围。')
            : msg('当前查询到') + ' ' + count.data + (' ' + msg('个实例，实际数量可能变化。'))}
      </p>
      <label>
        {msg('输入完整定义名称确认')}
        <Input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <Alert type="error" message={error} />}
    </Modal>
  )
}
