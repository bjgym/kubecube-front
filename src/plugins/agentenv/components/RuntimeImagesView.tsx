import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Tag, Tooltip, message } from 'antd'
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, resolveRuntimeImagePresetList, runtimeImagePurposeLabel } from '../domain/helpers'
import { normalizeToolchain } from '../domain/toolchain'
import type { RuntimeDefaults, RuntimeImageInput, RuntimeImageItem, RuntimeImagePreset, RuntimeImagePurpose } from '../domain/types'
import { StateBlock } from './StateBlock'
import { AgentEnvTable } from './AgentEnvTable'

const FALLBACK_RUNTIME_IMAGE = 'docker-hub.gitee.work/gitee-test/agentenv-runtime-ubuntu:v0.1.7'
const FALLBACK_DEFAULTS: RuntimeDefaults = {
  builtin_image: true,
  runtime_image: FALLBACK_RUNTIME_IMAGE,
  toolchain: { enabled: true, tools: {} },
}

interface RuntimeImageFormValues {
  name: string
  scope: 'platform' | 'tenant'
  image_ref: string
  purpose: RuntimeImagePurpose
  description?: string
  enabled: boolean
}

interface RuntimeImageRow {
  key: string
  kind: 'preset' | 'catalog'
  name: string
  scope: 'preset' | 'platform' | 'tenant'
  tenant?: string
  image_ref: string
  purpose: RuntimeImagePurpose
  enabled: boolean
  description?: string
  template_count: number
  templates?: string[]
  source?: RuntimeImagePreset['source']
  item?: RuntimeImageItem
}

export function RuntimeImagesView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()
  const queryClient = useQueryClient()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<RuntimeImageItem | null>(null)
  const [formError, setFormError] = useState('')
  const [form] = Form.useForm<RuntimeImageFormValues>()

  const runtimeDefaults = useQuery({
    queryKey: ['agentenv', 'runtime-defaults'],
    queryFn: async ({ signal }) => {
      if (typeof context.api.getRuntimeDefaults !== 'function') return FALLBACK_DEFAULTS
      const defaults = await context.api.getRuntimeDefaults({ signal })
      return {
        builtin_image: defaults?.builtin_image,
        auto_seed_env_templates: defaults?.auto_seed_env_templates,
        runtime_image: defaults?.runtime_image || FALLBACK_RUNTIME_IMAGE,
        presets: defaults?.presets,
        toolchain: normalizeToolchain(defaults?.toolchain ?? { enabled: true, tools: {} }),
      }
    },
    staleTime: 60_000,
  })
  const runtimeImages = useQuery({
    queryKey: ['agentenv', 'runtime-images', context.scope.tenant],
    queryFn: async ({ signal }) => {
      if (typeof context.api.listRuntimeImages !== 'function') return { items: [], total: 0 }
      return context.api.listRuntimeImages({ tenant: context.scope.tenant || undefined, include_disabled: true }, { signal })
    },
    staleTime: 30_000,
  })

  const canManage = Boolean(context.platformAdmin || context.tenantAdmin)
  const canManageRow = (row: RuntimeImageRow) => {
    if (row.kind !== 'catalog') return false
    if (row.scope === 'platform') return Boolean(context.platformAdmin)
    return Boolean(context.platformAdmin || (context.tenantAdmin && (!row.tenant || row.tenant === context.scope.tenant)))
  }

  const rows = useMemo<RuntimeImageRow[]>(() => {
    const presetRows = resolveRuntimeImagePresetList(runtimeDefaults.data ?? FALLBACK_DEFAULTS).map((preset) => ({
      key: `preset:${preset.key || preset.image_ref}`,
      kind: 'preset' as const,
      name: preset.label,
      scope: 'preset' as const,
      image_ref: preset.image_ref,
      purpose: preset.purpose,
      enabled: true,
      description: preset.description,
      template_count: 0,
      source: preset.source,
    }))
    const catalogRows = (runtimeImages.data?.items ?? []).map((item) => ({
      key: `catalog:${item.id}`,
      kind: 'catalog' as const,
      name: item.name,
      scope: item.scope,
      tenant: item.tenant,
      image_ref: item.image_ref,
      purpose: item.purpose,
      enabled: item.enabled,
      description: item.description,
      template_count: item.template_count ?? item.templates?.length ?? 0,
      templates: item.templates,
      item,
    }))
    return [...presetRows, ...catalogRows]
  }, [runtimeDefaults.data, runtimeImages.data])

  const save = useMutation({
    mutationFn: async (values: RuntimeImageFormValues) => {
      const scope = values.scope
      const tenant = scope === 'tenant' ? editing?.tenant || context.scope.tenant || undefined : undefined
      const payload: RuntimeImageInput = {
        name: values.name.trim(),
        scope,
        tenant,
        image_ref: values.image_ref.trim(),
        purpose: values.purpose,
        description: values.description?.trim() || undefined,
        enabled: Boolean(values.enabled),
      }
      if (editing) return context.api.updateRuntimeImage(editing.id, payload, tenant)
      return context.api.createRuntimeImage(payload)
    },
    onSuccess: async () => {
      setEditorOpen(false)
      setEditing(null)
      setFormError('')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runtime-images'] })
      void message.success(msg('自定义镜像已保存'))
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const toggle = useMutation({
    mutationFn: async (row: RuntimeImageRow) => {
      const item = row.item!
      const tenant = item.scope === 'tenant' ? item.tenant || context.scope.tenant || undefined : undefined
      return context.api.updateRuntimeImage(
        item.id,
        {
          name: item.name,
          scope: item.scope,
          tenant,
          image_ref: item.image_ref,
          purpose: item.purpose,
          description: item.description,
          enabled: !item.enabled,
        },
        tenant,
      )
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runtime-images'] })
      void message.success(msg('镜像状态已更新'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (item: RuntimeImageItem) =>
      context.api.deleteRuntimeImage(item.id, item.scope === 'tenant' ? item.tenant || context.scope.tenant || undefined : undefined),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'runtime-images'] })
      void message.success(msg('自定义镜像已删除'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openCreate = () => {
    setEditing(null)
    setFormError('')
    form.resetFields()
    form.setFieldsValue({
      name: '',
      scope: context.platformAdmin ? 'platform' : 'tenant',
      image_ref: '',
      purpose: 'custom',
      description: '',
      enabled: true,
    })
    setEditorOpen(true)
  }
  const openEdit = (row: RuntimeImageRow) => {
    const item = row.item
    if (!item) return
    setEditing(item)
    setFormError('')
    form.resetFields()
    form.setFieldsValue({
      name: item.name,
      scope: item.scope,
      image_ref: item.image_ref,
      purpose: item.purpose,
      description: item.description ?? '',
      enabled: item.enabled,
    })
    setEditorOpen(true)
  }
  const closeEditor = () => {
    setEditorOpen(false)
    setEditing(null)
    setFormError('')
  }
  const refresh = () => {
    void runtimeDefaults.refetch()
    void runtimeImages.refetch()
  }
  const copyRef = async (value: string) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(value)
      void message.success(msg('已复制'))
    } catch {
      void message.error(msg('复制失败，请手动选择文本复制'))
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-runtime-images-view">
      <Alert
        className="min-w-0 break-words"
        type="info"
        showIcon
        title={msg(
          '预置镜像（agentenv-runtime-ubuntu、agentenv-runtime-work）版本由 Helm Chart（kubecube-chart/values*.yaml 的 global.images.agentenvRuntimeUbuntu / agentenvRuntimeWork）统一维护，此处为只读；自定义镜像支持平台级与租户级维护。',
        )}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<RefreshCw size={14} />} loading={runtimeDefaults.isFetching || runtimeImages.isFetching} onClick={refresh}>
          {msg('刷新')}
        </Button>
        <Button type="primary" icon={<Plus size={14} />} disabled={!canManage} onClick={openCreate}>
          {msg('新增自定义镜像')}
        </Button>
      </div>
      {runtimeDefaults.error ? (
        <Alert
          type="warning"
          showIcon
          title={msg('镜像预置读取失败，仅显示内置兜底镜像。')}
          action={<Button onClick={() => void runtimeDefaults.refetch()}>{msg('重试')}</Button>}
        />
      ) : null}
      {runtimeImages.error ? (
        <Alert
          type="error"
          showIcon
          title={msg('镜像目录加载失败')}
          description={errorMessage(runtimeImages.error)}
          action={<Button onClick={() => void runtimeImages.refetch()}>{msg('重试')}</Button>}
        />
      ) : null}
      <StateBlock loading={runtimeDefaults.isLoading || runtimeImages.isLoading} minHeight={180}>
        <AgentEnvTable<RuntimeImageRow>
          rowKey="key"
          size="small"
          dataSource={rows}
          pagination={false}
          scroll={{ x: 920 }}
          columns={[
            {
              title: msg('名称'),
              dataIndex: 'name',
              width: 196,
              fixed: 'left',
              onHeaderCell: () => ({ style: { background: 'var(--color-surface)' } }),
              render: (_value: string, row) => (
                <div className="flex min-w-0 flex-wrap items-center gap-1">
                  <Tooltip title={row.name}>
                    <span className="min-w-0 truncate">{row.name}</span>
                  </Tooltip>
                  {row.kind === 'preset' ? (
                    <>
                      <Tag className="m-0 shrink-0" color={toneTagColor('info')}>
                        {msg('预置')}
                      </Tag>
                      <Tag className="m-0 shrink-0">{row.source === 'builtin_fallback' ? msg('内置兜底') : 'Helm Chart'}</Tag>
                    </>
                  ) : null}
                </div>
              ),
            },
            {
              title: msg('作用域'),
              key: 'scope',
              width: 112,
              render: (_value, row) => (
                <span>
                  {row.scope === 'preset'
                    ? msg('预置')
                    : row.scope === 'platform'
                      ? msg('平台')
                      : msg('租户 · {{0}}', row.tenant || context.scope.tenant || '-')}
                </span>
              ),
            },
            {
              title: msg('镜像引用'),
              dataIndex: 'image_ref',
              minWidth: 180,
              ellipsis: false,
              render: (_value: string, row) => (
                <div className="flex min-w-0 items-center gap-1">
                  <Tooltip title={row.image_ref}>
                    <span className="min-w-0 flex-1 truncate font-mono">{row.image_ref}</span>
                  </Tooltip>
                  <Tooltip title={msg('复制')}>
                    <Button
                      type="text"
                      size="small"
                      className="shrink-0"
                      aria-label={msg('复制镜像引用')}
                      icon={<Copy size={13} />}
                      onClick={() => void copyRef(row.image_ref)}
                    />
                  </Tooltip>
                </div>
              ),
            },
            {
              title: msg('用途'),
              dataIndex: 'purpose',
              width: 84,
              render: (value: RuntimeImagePurpose) => runtimeImagePurposeLabel(value),
            },
            {
              title: msg('状态'),
              dataIndex: 'enabled',
              width: 76,
              render: (value: boolean) => <Tag color={value ? 'success' : 'default'}>{value ? msg('启用') : msg('停用')}</Tag>,
            },
            {
              title: msg('引用模板'),
              key: 'templates',
              width: 84,
              render: (_value, row) => {
                if (row.kind === 'preset') return <span className="text-ink-weak">—</span>
                if (row.template_count <= 0) return <span>0</span>
                const detail = row.templates?.length ? row.templates.join(msg('、')) : msg('{{0}} 个环境模板引用', row.template_count)
                return (
                  <Tooltip title={detail}>
                    <span>{row.template_count}</span>
                  </Tooltip>
                )
              },
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 188,
              fixed: 'right',
              onHeaderCell: () => ({ style: { background: 'var(--color-surface)' } }),
              render: (_value, row) => {
                if (row.kind === 'preset') {
                  return (
                    <Tooltip title={msg('由 Helm Chart 维护，只读')}>
                      <span className="text-xs text-ink-weak">{msg('只读')}</span>
                    </Tooltip>
                  )
                }
                if (!canManageRow(row)) return <span className="text-xs text-ink-weak">{msg('只读')}</span>
                const item = row.item!
                return (
                  <Space size={0} wrap>
                    <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEdit(row)}>
                      {msg('编辑')}
                    </Button>
                    <Button
                      type="link"
                      size="small"
                      loading={toggle.isPending && toggle.variables?.key === row.key}
                      onClick={() => toggle.mutate(row)}
                    >
                      {row.enabled ? msg('停用') : msg('启用')}
                    </Button>
                    {row.template_count > 0 ? (
                      <Tooltip title={msg('被 {{0}} 个环境模板引用，无法删除；可改为停用', row.template_count)}>
                        <span>
                          <Button type="link" danger size="small" disabled icon={<Trash2 size={13} />}>
                            {msg('删除')}
                          </Button>
                        </span>
                      </Tooltip>
                    ) : (
                      <Popconfirm
                        title={msg('删除镜像 {{0}}？', row.name)}
                        okText={msg('删除')}
                        cancelText={msg('取消')}
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(item)}
                      >
                        <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                          {msg('删除')}
                        </Button>
                      </Popconfirm>
                    )}
                  </Space>
                )
              },
            },
          ]}
        />
      </StateBlock>
      <Modal
        open={editorOpen}
        title={editing ? msg('编辑自定义镜像') : msg('新增自定义镜像')}
        width="min(620px, 96vw)"
        destroyOnHidden
        okText={msg('保存')}
        cancelText={msg('取消')}
        confirmLoading={save.isPending}
        onCancel={closeEditor}
        onOk={() => form.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item name="name" label={msg('名称')} rules={[{ required: true, whitespace: true, message: msg('请输入名称') }]}>
            <Input maxLength={128} placeholder={msg('例如 团队通用镜像')} />
          </Form.Item>
          <Form.Item name="scope" label={msg('作用域')} rules={[{ required: true, message: msg('请选择作用域') }]}>
            <Select
              disabled={Boolean(editing)}
              options={[
                ...(context.platformAdmin ? [{ value: 'platform', label: msg('平台') }] : []),
                {
                  value: 'tenant',
                  label: context.scope.tenant ? msg('租户 · {{0}}', context.scope.tenant) : msg('租户'),
                },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="image_ref"
            label={msg('镜像引用')}
            rules={[{ required: true, whitespace: true, message: msg('请输入镜像引用') }]}
          >
            <Input className="font-mono" placeholder="registry.example/team/runtime:v1" />
          </Form.Item>
          <Form.Item name="purpose" label={msg('用途')} rules={[{ required: true, message: msg('请选择用途') }]}>
            <Select
              options={(['general', 'work', 'custom'] as const).map((value) => ({
                value,
                label: runtimeImagePurposeLabel(value),
              }))}
            />
          </Form.Item>
          <Form.Item name="description" label={msg('描述')}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="enabled" label={msg('启用')} valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
