import type { Context } from '@deepseek-ai/cordis'
import { Alert, Modal, Space, Tag } from 'antd'
import { Boxes, ChevronDown, FileCode2, Settings2, TerminalSquare } from 'lucide-react'
import { useId, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { ResourceContext, ResourceDefinition } from '@/api/resource'
import type { ResourceConfig } from '@/config/resources'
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
}: {
  navProps: NavMenuProps
  label: string
  icon?: ComponentType<{ size?: number }>
}) {
  const [open, setOpen] = useState(false)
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
          onClick={() => setOpen((value) => !value)}
        >
          <Icon size={14} />
          <span>{label}</span>
          <ChevronDown className={open ? 'open' : ''} size={14} />
        </button>
      ) : (
        <span className={labelClass} style={{ paddingLeft: `${paddingLeft}px` }}>
          <Icon size={14} />
          <span>{label}</span>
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
  label,
  icon: Icon = Boxes,
}: {
  navProps: NavMenuProps
  path: string
  label: string
  icon?: ComponentType<{ size?: number }>
}) {
  const base = path.endsWith('/list') ? path.slice(0, -5) : path
  const active = navProps.current === path || (Boolean(base) && navProps.current.startsWith(`${base}/`))
  const depth = navProps.depth ?? (navProps.nested ? 1 : 0)
  return (
    <button
      className={`shell-nav-item${active ? ' active' : ''}${depth ? ' nested' : ''}`}
      type="button"
      style={depth ? { paddingLeft: `${18 + depth * 14}px` } : undefined}
      onClick={() => navProps.activate(path)}
    >
      <Icon size={14} />
      <span>{label}</span>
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
  const available = ctx.actions.has(action)
  const depth = _navProps.depth ?? (_navProps.nested ? 1 : 0)
  return (
    <button
      className={`shell-nav-item${depth ? ' nested' : ''}`}
      type="button"
      style={depth ? { paddingLeft: `${18 + depth * 14}px` } : undefined}
      disabled={!available}
      onClick={() => void ctx.actions.invoke(action)}
    >
      <Icon size={14} />
      <span>{label}</span>
      {/*
        The spacing sits on a plain <span> rather than on the Tag itself: antd
        injects `.ant-tag` unlayered, and its reset sets `margin: 0`, which
        outranks the `ml-auto` utility inside `@layer utilities` no matter how
        specific the selector is. A wrapper without antd's reset lets the utility
        apply, and it is not a `!important`.
      */}
      {!available ? (
        <span className="ml-auto">
          <Tag>未启用</Tag>
        </span>
      ) : null}
    </button>
  )
}

export function ConsoleNavIcon({ type }: { type: string }) {
  const map: Record<string, ComponentType<{ size?: number }>> = {
    deployments: Boxes,
    statefulsets: Settings2,
    daemonsets: Settings2,
    cronjobs: FileCode2,
    jobs: FileCode2,
    pods: Boxes,
    services: TerminalSquare,
    ingresses: FileCode2,
    configmaps: FileCode2,
    secrets: FileCode2,
    persistentvolumeclaims: Boxes,
  }
  const Icon = map[type] ?? Boxes
  return <Icon size={14} />
}

export function YamlEditorModal({
  ctx,
  open,
  title,
  value,
  readOnly = false,
  error,
  submitting = false,
  onChange,
  onCancel,
  onSubmit,
}: {
  ctx: Context
  open: boolean
  title: ReactNode
  value: string
  readOnly?: boolean
  error?: string
  submitting?: boolean
  onChange?: (value: string) => void
  onCancel: () => void
  onSubmit?: () => void | Promise<void>
}) {
  return (
    <Modal
      open={open}
      title={title}
      width="min(980px, 96vw)"
      destroyOnHidden
      mask={{ closable: false }}
      confirmLoading={submitting}
      okText={readOnly ? '关闭' : '保存并应用'}
      cancelText="取消"
      onCancel={onCancel}
      onOk={() => {
        if (readOnly) onCancel()
        else void onSubmit?.()
      }}
      okButtonProps={{ style: readOnly ? { display: 'none' } : undefined }}
    >
      <Space orientation="vertical" size={12} className="w-full">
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

export function ResourceTitle({ config, name, status }: { config: ResourceConfig; name: string; status?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="grid gap-0.5">
        <strong>{name}</strong>
        <span className="text-xs text-ink-sub">{config.shortTitle}</span>
      </div>
      {status ? <Tag>{status}</Tag> : null}
    </div>
  )
}

export function ConsolePageActions({ children, extra }: { children?: ReactNode; extra?: ReactNode }) {
  return (
    <Space wrap>
      {children}
      {extra}
    </Space>
  )
}

export function useYamlModalState() {
  const [open, setOpen] = useState(false)
  const [content, setContent] = useState('')
  return { open, setOpen, content, setContent }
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
