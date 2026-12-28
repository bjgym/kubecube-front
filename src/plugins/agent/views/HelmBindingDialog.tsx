import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Form, Input, Modal, Table, Tag, Typography, message } from 'antd'
import { Search } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi, AgentHelmBindingPreview } from '@/api/agent'
import type { AgentHelmReleaseBinding, AgentTargetObject, ResourceGroup } from '@/types/agent'
import { Card } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'

/** The bindings left after one release is disassociated. */
export function withoutHelmBinding(
  bindings: AgentHelmReleaseBinding[] | undefined,
  removed: AgentHelmReleaseBinding,
): AgentHelmReleaseBinding[] {
  return (bindings || []).filter(
    (entry) => !(entry.cluster === removed.cluster && entry.namespace === removed.namespace && entry.name === removed.name),
  )
}

function bindingKey(binding: AgentHelmReleaseBinding): string {
  return `${binding.cluster}/${binding.namespace}/${binding.name}`
}

/** Only drop the reviewed association. Never release its objects or uninstall the chart. */
export function UnbindRelease({
  api,
  group,
  cluster,
  binding,
  disabled,
  reason,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  binding: AgentHelmReleaseBinding
  disabled: boolean
  reason?: string
}) {
  const msg = useMessage()

  const client = useQueryClient()
  const [review, setReview] = useState<ResourceGroup>()
  const remove = useMutation({
    mutationFn: async (snapshot: ResourceGroup) => {
      const { namespace, name, uid, resourceVersion } = snapshot.metadata
      if (disabled || !namespace || uid !== group.metadata.uid) throw new Error(msg('请重新确认资源组和编辑权限'))
      return api.patchResourceGroup(
        namespace,
        name,
        {
          metadata: { uid, resourceVersion },
          spec: { helmBindings: withoutHelmBinding(snapshot.spec.helmBindings, binding) },
        },
        cluster,
      )
    },
    onSuccess: () => {
      setReview(undefined)
      void message.success(msg('已解除 Helm Release 关联'))
      void client.invalidateQueries({ queryKey: ['agent', 'group', cluster, group.metadata.namespace, group.metadata.name] })
      void client.invalidateQueries({ queryKey: ['agent', 'groups'] })
    },
  })
  return (
    <>
      <Button
        type="link"
        size="small"
        danger
        disabled={disabled}
        title={reason}
        data-test={'remove-helm-binding-' + binding.name}
        onClick={() => {
          remove.reset()
          setReview(group)
        }}
      >
        {msg('解除关联')}
      </Button>
      <Modal
        open={Boolean(review)}
        title={msg('解除 Helm Release 关联')}
        okText={msg('确认解除')}
        cancelText={msg('取消')}
        okButtonProps={{ danger: true, disabled }}
        confirmLoading={remove.isPending}
        onOk={() => review && !disabled && !remove.isPending && remove.mutate(review)}
        onCancel={() => !remove.isPending && setReview(undefined)}
      >
        <p className="[overflow-wrap:anywhere]">
          {msg('解除')} {binding.namespace}/{binding.name} {msg('与资源组')} {group.metadata.name}{' '}
          {msg('的关联后，将无法再为它创建 Helm 管理会话。 Release 和已有组成员都会保留。')}
        </p>
        {remove.isError ? <Alert type="error" showIcon title={msg('解除关联失败')} description={userFacingError(remove.error)} /> : null}
      </Modal>
    </>
  )
}

function resourceRowsOf(binding?: AgentHelmReleaseBinding): AgentTargetObject[] {
  return binding?.resources || []
}

/** One row's key: a release may manage the same name in two kinds. */
function resourceRowKey(resource: AgentTargetObject): string {
  return [resource.apiVersion || '', resource.kind || '', resource.namespace || '', resource.name || '', resource.uid || ''].join('/')
}

/**
 * Associate one existing Helm release with a resource group.
 *
 * The association is preview-first: typing a release name reads it and shows
 * the objects it currently owns, and only a second, explicit confirmation
 * writes the binding. The digest the preview answered with travels with that
 * confirmation, so a release that was upgraded in between is refused rather
 * than bound at a state nobody reviewed.
 *
 * Only a release in the group's own cluster and namespace can be associated;
 * the server refuses anything else and this dialog states the same boundary.
 */
export function HelmBindingDialog({
  api,
  group,
  cluster,
  onClose,
  onBound,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  onClose: () => void
  onBound?: () => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const [releaseName, setReleaseName] = useState('')
  const [preview, setPreview] = useState<AgentHelmBindingPreview | null>(null)
  const [error, setError] = useState('')
  const bound = new Set((group.spec.helmBindings || []).map(bindingKey))

  const previewBinding = useMutation({
    mutationFn: (value: string) => api.bindHelmRelease(namespace, name, { name: value }, cluster),
    onSuccess: (result) => {
      setError('')
      setPreview(result)
    },
    onError: (err) => {
      setPreview(null)
      setError(userFacingError(err))
    },
  })

  const confirmBinding = useMutation({
    mutationFn: (input: { name: string; digest: string }) =>
      api.bindHelmRelease(namespace, name, { name: input.name, confirm: true, digest: input.digest }, cluster),
    onSuccess: () => {
      void message.success(msg('已关联 Helm Release'))
      void queryClient.invalidateQueries({ queryKey: ['agent', 'group'] })
      void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
      onBound?.()
      onClose()
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const runPreview = () => {
    if (previewBinding.isPending || confirmBinding.isPending) return
    const value = releaseName.trim()
    if (!value) {
      setError(msg('请填写要关联的 Helm Release 名称'))
      return
    }
    if (bound.has(`${cluster}/${namespace}/${value}`)) {
      setError(msg('Release {{0}} 已经关联到这个资源组', value))
      return
    }
    setError('')
    previewBinding.mutate(value)
  }

  const binding = preview?.binding
  const resources = resourceRowsOf(binding)
  const pending = previewBinding.isPending || confirmBinding.isPending

  return (
    <Modal
      open
      width={760}
      title={msg('关联已有的 Helm Release · {{0}}', group.spec.displayName || name)}
      okText={msg('确认关联')}
      cancelText={msg('取消')}
      confirmLoading={confirmBinding.isPending}
      okButtonProps={{ disabled: !preview || pending }}
      onOk={() => {
        if (!binding || !preview) return
        confirmBinding.mutate({ name: binding.name, digest: preview.digest })
      }}
      onCancel={onClose}
      destroyOnHidden
      data-test="helm-binding-dialog"
    >
      <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
        {msg('只能关联资源组所在集群与命名空间内的 Release（')}
        {cluster || '—'} / {namespace || '—'}
        {msg('）。先预览它管理的资源。关联不会安装或升级 Release，也不会改变已有资源的归属。')}
      </Typography.Paragraph>
      {error ? <Alert className="mb-3" type="error" showIcon title={msg('Helm Release 关联未完成')} description={error} /> : null}
      <Form layout="vertical">
        <Form.Item
          label={msg('Release 名称')}
          required
          extra={msg('填写命名空间中已存在的 Helm Release 名称；预览会读取它当前的版本与资源。')}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              disabled={pending}
              value={releaseName}
              placeholder={msg('如 shop-web-release')}
              onChange={(event) => {
                setReleaseName(event.target.value)
                setPreview(null)
              }}
              onPressEnter={runPreview}
              className="min-w-56 flex-1"
              data-test="helm-binding-name"
            />
            <Button
              icon={<Search size={14} />}
              loading={previewBinding.isPending}
              disabled={pending}
              onClick={runPreview}
              data-test="helm-binding-preview"
            >
              {msg('预览')}
            </Button>
          </div>
        </Form.Item>
      </Form>
      {previewBinding.isPending ? <Typography.Text type="secondary">{msg('正在读取 Release 及其管理的资源…')}</Typography.Text> : null}
      {binding ? (
        <>
          <Card tone="sunken" className="mb-3" data-test="helm-binding-preview-summary">
            <Descriptions
              size="small"
              column={{ xs: 1, md: 2 }}
              items={[
                { key: 'release', label: 'Release', children: binding.name },
                { key: 'location', label: msg('集群 / 命名空间'), children: `${binding.cluster} / ${binding.namespace}` },
                { key: 'chart', label: msg('Chart 版本'), children: binding.chartVersion || '—' },
                { key: 'revision', label: msg('修订'), children: binding.revision ?? '—' },
                {
                  key: 'uid',
                  label: msg('实例身份'),
                  children: binding.uid ? <Typography.Text code>{binding.uid}</Typography.Text> : '—',
                },
                { key: 'resources', label: msg('管理的资源'), children: String(resources.length) },
              ]}
            />
          </Card>
          <Table<AgentTargetObject>
            size="small"
            pagination={false}
            rowKey={resourceRowKey}
            dataSource={resources}
            locale={{ emptyText: msg('该 Release 当前没有可读的管理资源；关联后升级仍会按渲染结果复核影响范围。') }}
            columns={[
              {
                title: msg('对象'),
                key: 'object',
                render: (_, resource) => (
                  <span className="flex min-w-0 items-center gap-2">
                    <Tag className="!mr-0">{resource.kind || '—'}</Tag>
                    <span className="truncate text-ink">{resource.name || '—'}</span>
                  </span>
                ),
              },
              {
                title: msg('命名空间'),
                dataIndex: 'namespace',
                width: 160,
                render: (value?: string) => value || '—',
              },
              {
                title: msg('API 版本'),
                dataIndex: 'apiVersion',
                width: 160,
                render: (value?: string) => value || '—',
              },
            ]}
          />
        </>
      ) : null}
    </Modal>
  )
}
