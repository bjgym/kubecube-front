import { useMessage } from '@/shell/i18n/messages'
import { useScopeState } from '@/shell/scope-service'
import { changedLines } from '@/domain/resource-actions'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Modal, Space, Tag } from 'antd'
import { Boxes, ChevronDown, TerminalSquare } from 'lucide-react'
import { useId, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { ResourceContext, ResourceDefinition } from '@/api/resource'
import { MonacoYamlEditor } from '@/shell/components/MonacoYamlEditor'
import type { NavMenuProps } from '@/shell/ui-service'
import './shared.css'

export interface OverlayState<T> {
  open: boolean
  payload?: T
}

export interface OverlayController<T> {
  get(): OverlayState<T>
  subscribe(listener: () => void): () => void
  open(payload?: T): void
  close(): void
}

export function createOverlayController<T>(): OverlayController<T> {
  let state: OverlayState<T> = Object.freeze({ open: false })
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open(payload) {
      state = Object.freeze({ open: true, payload })
      notify()
    },
    close() {
      state = Object.freeze({ open: false })
      notify()
    },
  }
}

export function useOverlay<T>(controller: OverlayController<T>): OverlayState<T> {
  return useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.get(),
  )
}

export function scopedPath(ctx: Context, path: string): string {
  return `${path}${ctx.router.search}`
}

export function resourceContext(state: { cluster: string; namespace: string }, name?: string): ResourceContext {
  return { cluster: state.cluster, namespace: state.namespace, name }
}

export function scopeReady(state: { cluster: string; namespace: string }, definition: ResourceDefinition): boolean {
  return Boolean(state.cluster && (!definition.namespaced || state.namespace))
}

export function userFacingError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function NavGroup({
  navProps,
  label,
  icon: Icon = Boxes,
  expandActive = false,
}: {
  navProps: NavMenuProps
  label: string
  icon?: ComponentType<{ size?: number }>
  expandActive?: boolean
}) {
  const msg = useMessage()
  const [choice, setChoice] = useState<{ route: string; open: boolean }>()
  const open =
    (expandActive || navProps.area === 'platform' || navProps.area === 'control') && navProps.containsActive
      ? choice?.route === navProps.current
        ? choice.open
        : true
      : (choice?.open ?? false)
  const contentId = useId()
  const hasChildren = Boolean(navProps.children)
  const depth = navProps.depth ?? 0
  const paddingLeft = depth === 0 ? 10 : 18 + depth * 14
  const labelClass = `shell-nav-group-label${navProps.containsActive ? ' active' : ''}`

  return (
    <div className="shell-nav-group" data-current={navProps.current} data-depth={depth}>
      {hasChildren ? (
        <button
          className={labelClass}
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          style={{ paddingLeft: `${paddingLeft}px` }}
          onClick={() => setChoice({ route: navProps.current, open: !open })}
        >
          <Icon size={14} />
          <span>{msg(label)}</span>
          <ChevronDown className={open ? 'open' : ''} size={14} />
        </button>
      ) : (
        <span className={labelClass} style={{ paddingLeft: `${paddingLeft}px` }}>
          <Icon size={14} />
          <span>{msg(label)}</span>
        </span>
      )}
      {hasChildren ? (
        open ? (
          <div id={contentId} className="shell-nav-group-children">
            {navProps.children}
          </div>
        ) : null
      ) : null}
    </div>
  )
}

export function NavItem({
  navProps,
  path,
  hint,
  label,
  icon: Icon = Boxes,
}: {
  navProps: NavMenuProps
  path: string
  hint?: string
  label: string
  icon?: ComponentType<{ size?: number }>
}) {
  const msg = useMessage()
  const active = navProps.containsActive
  const depth = navProps.depth ?? (navProps.nested ? 1 : 0)
  return (
    <button
      className={`shell-nav-item${active ? ' active' : ''}${depth ? ' nested' : ''}`}
      type="button"
      aria-label={hint ? msg(label) : undefined}
      title={hint ? msg(hint) : undefined}
      aria-current={active ? 'page' : undefined}
      style={depth ? { paddingLeft: `${18 + depth * 14}px` } : undefined}
      onClick={() => navProps.activate(path)}
    >
      <Icon size={14} />
      <span>
        {msg(label)}
        {hint ? <small className="block text-ink-sub">{msg(hint)}</small> : null}
      </span>
    </button>
  )
}

export function NavActionItem({
  navProps: _navProps,
  ctx,
  action,
  label,
  icon: Icon = TerminalSquare,
}: {
  navProps: NavMenuProps
  ctx: Context
  action: string
  label: string
  icon?: ComponentType<{ size?: number }>
}) {
  const msg = useMessage()

  const scope = useScopeState()
  const reason = !ctx.actions.has(action)
    ? msg('未启用')
    : !scope.initialized || scope.loading
      ? msg('读取范围中')
      : scope.error
        ? msg('范围读取失败')
        : scope.replacement
          ? msg('待确认范围')
          : !scope.cluster
            ? msg('请选择集群')
            : ''

  const depth = _navProps.depth ?? (_navProps.nested ? 1 : 0)
  return (
    <button
      className={`shell-nav-item flex-wrap${depth ? ' nested' : ''}`}
      type="button"
      style={depth ? { paddingLeft: `${18 + depth * 14}px` } : undefined}
      aria-label={msg(label)}
      title={reason || undefined}
      disabled={Boolean(reason)}
      onClick={() => void ctx.actions.invoke(action)}
    >
      <Icon size={14} />
      <span>{msg(label)}</span>
      {/*
        The spacing sits on a plain <span> rather than on the Tag itself: antd
        injects `.ant-tag` unlayered, and its reset sets `margin: 0`, which
        outranks the `ml-auto` utility inside `@layer utilities` no matter how
        specific the selector is. A wrapper without antd's reset lets the utility
        apply, and it is not a `!important`.
      */}
      {reason ? (
        <span className="ml-auto">
          <Tag>{reason}</Tag>
        </span>
      ) : null}
    </button>
  )
}

export function YamlEditorModal({
  initialValue,
  ctx,
  open,
  title,
  value,
  readOnly = false,
  readOnlyReason,
  error,
  submitting = false,
  onChange,
  onCancel,
  onSubmit,
}: {
  initialValue?: string
  ctx: Context
  open: boolean
  title: ReactNode
  value: string
  readOnly?: boolean
  readOnlyReason?: ReactNode
  error?: string
  submitting?: boolean
  onChange?: (value: string) => void
  onCancel: () => void
  onSubmit?: () => void | Promise<void>
}) {
  const msg = useMessage()

  const [modal, holder] = Modal.useModal()
  const dirty = !readOnly && initialValue !== undefined && initialValue !== value
  const close = () => {
    if (!dirty) onCancel()
    else modal.confirm({ title: msg('放弃未保存的 YAML 修改？'), cancelText: msg('继续编辑'), okText: msg('放弃修改'), onOk: onCancel })
  }
  return (
    <Modal
      open={open}
      title={title}
      width="min(980px, 96vw)"
      destroyOnHidden
      mask={{ closable: false }}
      confirmLoading={submitting}
      okText={msg('保存并应用')}
      cancelText={readOnly ? msg('关闭') : msg('取消')}
      onCancel={close}
      onOk={() => {
        if (readOnly) onCancel()
        else void onSubmit?.()
      }}
      okButtonProps={{ style: readOnly ? { display: 'none' } : undefined }}
    >
      <Space orientation="vertical" size={12} className="w-full">
        {holder}
        {dirty ? (
          <details>
            <summary>{msg('查看修改差异')}</summary>
            <pre className="max-h-48 overflow-auto">{changedLines(initialValue!, value)}</pre>
          </details>
        ) : null}
        {readOnly && readOnlyReason ? <Alert type="info" showIcon message={readOnlyReason} /> : null}
        {error ? <Alert type="error" showIcon message={error} /> : null}
        <MonacoYamlEditor
          ctx={ctx}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          ariaLabel={String(title)}
          height="min(62vh, 620px)"
        />
      </Space>
    </Modal>
  )
}

export const podDefinition: ResourceDefinition = {
  plural: 'pods',
  kind: 'Pod',
  group: '',
  version: 'v1',
  namespaced: true,
}

export const replicaSetDefinition: ResourceDefinition = {
  plural: 'replicasets',
  kind: 'ReplicaSet',
  group: 'apps',
  version: 'v1',
  namespaced: true,
}

export const jobDefinition: ResourceDefinition = {
  plural: 'jobs',
  kind: 'Job',
  group: 'batch',
  version: 'v1',
  namespaced: true,
}

export const eventDefinition: ResourceDefinition = {
  plural: 'events',
  kind: 'Event',
  group: '',
  version: 'v1',
  namespaced: true,
}

export const crdDefinition: ResourceDefinition = {
  plural: 'customresourcedefinitions',
  kind: 'CustomResourceDefinition',
  group: 'apiextensions.k8s.io',
  version: 'v1',
  namespaced: false,
}

export function containerNames(resource: KubeResourceLike): string[] {
  const spec = record(resource.spec)
  const direct = spec.containers
  const templated = record(record(spec.template).spec).containers
  const cronTemplated = record(record(record(record(spec.jobTemplate).spec).template).spec).containers
  const containers = Array.isArray(direct)
    ? direct
    : Array.isArray(templated)
      ? templated
      : Array.isArray(cronTemplated)
        ? cronTemplated
        : []
  return containers.map((item, index) => String(record(item).name || `container-${index + 1}`))
}

type KubeResourceLike = { spec?: unknown }

export function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export function protectedSecret(resource: KubeResourceLike): boolean {
  const metadata = record((resource as Record<string, unknown>).metadata)
  const labels = record(metadata.labels)
  const pureLabels = record(metadata.pureLabels)
  return labels['system/defaultImagePullSecret'] === 'true' || pureLabels['system/defaultImagePullSecret'] === 'true'
}
