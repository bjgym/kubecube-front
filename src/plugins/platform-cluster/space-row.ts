import { msg } from '@/shell/i18n/messages'
/**
 * The three ownership levels the platform writes on a namespace, plus the empty
 * value for a namespace nobody labels. `space` is the only level the console
 * manages as a space proper: a tenant or a project namespace belongs to the
 * tenant/project pages, and a sandbox belongs to an agent session.
 */
export type SpaceLevel = 'tenant' | 'project' | 'space' | 'sandbox' | ''

import type { Subnamespace } from '@/api/cluster'
import { NAMESPACE_LEVEL_LABEL, namespaceProject, namespaceTenant } from '@/domain/tenancy'

export interface SpaceRow {
  key: string
  cluster: string
  /** The cluster's Chinese display name the backend resolves, when it sends one. */
  clusterDisplayName?: string
  namespace: string
  tenant: string
  project: string
  level: SpaceLevel
  status: string
  unmanaged: boolean
  /** A managed space the backend reports as holding no ResourceQuota. */
  quotaMissing: boolean
  creationTimestamp?: string
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function levelValue(value: unknown): SpaceLevel {
  return value === 'tenant' || value === 'project' || value === 'space' || value === 'sandbox' ? value : ''
}

export function spaceRow(space: Subnamespace): SpaceRow {
  const metadata = record(space.namespaceBody?.metadata)
  const labels = record(metadata.labels)
  const cluster = String(space.cluster || '')
  const namespace = String(space.namespace || metadata.name || '')
  return {
    key: `${cluster}/${namespace}`,
    cluster,
    clusterDisplayName: space.clusterName ? String(space.clusterName) : undefined,
    namespace,
    tenant: String(space.tenant || namespaceTenant(labels)),
    project: String(space.project || namespaceProject(labels)),
    level: levelValue(labels[NAMESPACE_LEVEL_LABEL]),
    status: String(record(space.namespaceBody?.status).phase || 'Active'),
    unmanaged: Boolean(space.unmanaged),
    quotaMissing: Boolean(space.quotaMissing),
    creationTimestamp: metadata.creationTimestamp,
  }
}

/**
 * spaceLevelLabel names the level for the console. An unlabelled namespace is
 * reported as a space because that is how the console has always treated a
 * managed namespace that carries a project, and the level label is written on
 * every namespace the platform creates today.
 */
export function spaceLevelLabel(level: SpaceLevel): string {
  if (level === 'tenant') return msg('租户命名空间')
  if (level === 'project') return msg('项目命名空间')
  if (level === 'sandbox') return msg('沙箱')
  return msg('空间')
}

/**
 * structural reports whether this row is a namespace the platform owns as a tree
 * node rather than as a space: a tenant's own namespace or a project's.
 *
 * They are the middle of the tree — a project's spaces are created under its
 * namespace — so they are kept apart from the spaces in the inventory. A
 * workload placed in one is admitted under no quota, which the member cluster's
 * structural-workload webhook now refuses.
 */
export function structural(row: SpaceRow): boolean {
  return row.level === 'tenant' || row.level === 'project'
}

/**
 * spaceActions are the row actions the console offers, in the order they are
 * shown. They are all present on every row: an action that cannot run is shown
 * disabled with the reason, rather than omitted, so the set of things a space
 * can have done to it reads the same everywhere and the missing ones explain
 * themselves.
 */
export const SPACE_ACTIONS = ['onboard', 'offboard', 'edit', 'metadata', 'delete'] as const

export type SpaceAction = (typeof SPACE_ACTIONS)[number]

export interface SpaceActionState {
  action: SpaceAction
  /** Why the action cannot run, or '' when it can. */
  reason: string
}

export const SPACE_ACTION_LABELS: Record<SpaceAction, string> = {
  get onboard() {
    return msg('纳管')
  },
  get offboard() {
    return msg('取消纳管')
  },
  get edit() {
    return msg('调整配额')
  },
  get metadata() {
    return msg('元信息')
  },
  get delete() {
    return msg('删除')
  },
}

/**
 * A namespace-grain member's managed namespace is not at any tenancy level:
 * no tenant or project owns it. The console still shows it as the namespace the
 * member's cluster record manages, marked 受限, instead of as an unowned
 * namespace that an operator could adopt. The tenancy space actions do not
 * apply to it — the backend refuses onboarding, release and quota management
 * for the grain — so every row action names that refusal.
 */
export const NAMESPACE_GRAIN_SPACE_HINT =
  '命名空间粒度成员：平台只被授权管理其被管辖命名空间，它不归属租户或项目，不参与空间纳管、配额与释放'

export const NAMESPACE_GRAIN_ACTION_REASONS: Record<SpaceAction, string> = {
  get onboard() {
    return msg('命名空间粒度成员只管理其被管辖命名空间，不支持纳入租户或项目')
  },
  get offboard() {
    return msg('命名空间粒度成员只管理其被管辖命名空间，不支持取消纳管')
  },
  get edit() {
    return msg('命名空间粒度成员不参与空间配额管理')
  },
  get metadata() {
    return msg('命名空间粒度成员的元信息不在空间管理中编辑，请使用成员集群的 kubectl 账号')
  },
  get delete() {
    return msg('命名空间粒度成员不通过空间管理删除其被管辖命名空间')
  },
}

/**
 * How the inventory presents a row's management state. `restricted` is the
 * managed namespace of a namespace-grain member: the cluster record manages
 * it, so the console counts it under 已纳管, but it is not a tenant/project
 * space and every tenancy operation is refused.
 */
export type SpaceOwnership = 'managed' | 'unmanaged' | 'restricted'

/** The page's 纳管状态 filter; an empty value means no filter. */
export type SpaceManagementFilter = '' | 'managed' | 'unmanaged'

export function spaceOwnership(row: SpaceRow, namespaceGrain: boolean): SpaceOwnership {
  if (namespaceGrain) return 'restricted'
  return row.unmanaged ? 'unmanaged' : 'managed'
}

export function spaceMatchesManagement(row: SpaceRow, namespaceGrain: boolean, filter: SpaceManagementFilter): boolean {
  if (!filter) return true
  const ownership = spaceOwnership(row, namespaceGrain)
  return filter === 'unmanaged' ? ownership === 'unmanaged' : ownership !== 'unmanaged'
}

/**
 * SpaceViewer is who is asking. It is only the platform-administrator bit
 * because that is the one role the adoption endpoints check, and it is passed in
 * rather than read from a service so this stays a pure function the tests can
 * state every case of.
 */
export interface SpaceViewer {
  platformAdmin: boolean
  /** The row is the managed namespace of a namespace-grain member. */
  namespaceGrain?: boolean
}

/**
 * adoptionIsAdministratorOnly is the backend's rule stated once, for both the
 * row menu and the page header.
 *
 * `onboardNamespace` and `offboardNamespace` refuse anyone who is not a platform
 * administrator, because both change who may reach data that already exists.
 * Creating a space does not, so it stays available to every manager.
 */
export const adoptionIsAdministratorOnly = '纳管已有命名空间需要平台管理员权限，请联系平台管理员；你也可以改为创建新空间'

export const releaseIsAdministratorOnly = '取消纳管需要平台管理员权限，请联系平台管理员'

/**
 * spaceActionStates answers, for one row, whether each action can run and why
 * not.
 *
 * The reasons are the backend's own refusals stated in advance. Onboarding
 * refuses a namespace somebody already owns and releasing refuses one nobody
 * owns. 空间管理 only edits or deletes a space proper: a tenant's or a project's
 * namespace has a lifecycle its own page owns, and a sandbox belongs to the
 * agent session that created it.
 *
 * A manager who is not a platform administrator is told so on the two actions
 * the backend gates, instead of filling in a dialog and reading the refusal
 * afterwards. The operation they can run — creating a new space — stays offered.
 *
 * A row whose level is empty is a namespace an older platform labelled without
 * writing the level key. It is treated as a space, which is what the console has
 * always done with a namespace carrying an owner and a project, and which keeps
 * it from being stranded with no action at all.
 */
export function spaceActionStates(row: SpaceRow, viewer: SpaceViewer): SpaceActionState[] {
  if (viewer.namespaceGrain) {
    return SPACE_ACTIONS.map((action) => ({ action, reason: NAMESPACE_GRAIN_ACTION_REASONS[action] }))
  }

  const admin = viewer.platformAdmin
  const owned = !row.unmanaged

  // Why this row is not a space proper, or '' when it is one.
  const levelReason = (): string => {
    if (row.level === 'tenant') return msg('这是租户自身的命名空间，由租户页面管理')
    if (row.level === 'project') return msg('这是项目自身的命名空间，由项目页面管理')
    if (row.level === 'sandbox') return msg('这是会话沙箱命名空间，由创建它的会话管理')
    return ''
  }

  return [
    { action: 'onboard', reason: owned ? msg('该空间已纳管，无需重复纳管') : admin ? '' : msg(adoptionIsAdministratorOnly) },
    {
      action: 'offboard',
      reason: owned ? levelReason() || (admin ? '' : msg(releaseIsAdministratorOnly)) : msg('该空间尚未纳管，没有可取消的纳管关系'),
    },
    { action: 'edit', reason: owned ? levelReason() : msg('该空间尚未纳管，纳管后才能配置资源') },
    // Metadata is the one action every row keeps: labels and annotations are the
    // namespace's own, and editing them changes neither who owns it nor what runs.
    { action: 'metadata', reason: '' },
    { action: 'delete', reason: owned ? levelReason() : msg('未纳管的命名空间不由空间管理删除，请先纳管或在集群中处理') },
  ]
}
