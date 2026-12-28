import { msg } from '@/shell/i18n/messages'
/**
 * Which events an event tab shows.
 *
 * The Vue detail page could switch the event list between the resource itself
 * and its related Pods, pick one Pod, filter to Normal/Warning, and refresh on a
 * timer. The React page sends one fixed `fieldSelector` for the resource's own
 * name and kind, so a Deployment's failed scheduling shows up only on the Pod
 * that could not be placed, never on the Deployment the operator is looking at.
 */

export type EventScope = 'resource' | 'pods'

export interface EventSelectorInput {
  scope: EventScope
  /** The resource being viewed. */
  name: string
  kind: string
  /** The Pod to narrow to when the scope is `pods`; empty means every related Pod. */
  pod?: string
}

/**
 * The `fieldSelector` the API is asked with.
 *
 * A Pod scope is a name match, not a kind match: `involvedObject.kind=Pod` plus
 * the Pod name would also match a Pod that happens to share the workload's name,
 * so the name is the only filter and the caller re-checks the kind on the rows.
 */
export function eventFieldSelector(input: EventSelectorInput): string {
  if (input.scope === 'resource') return `involvedObject.name=${input.name},involvedObject.kind=${input.kind}`
  const pod = input.pod?.trim()
  return pod ? `involvedObject.name=${pod},involvedObject.kind=Pod` : 'involvedObject.kind=Pod'
}

/**
 * Whether a row is part of the requested scope.
 *
 * The API's `fieldSelector` is not a guarantee: a proxy that ignores it returns
 * every event in the namespace, and the Vue page filtered again on the client.
 */
export function eventInScope(
  event: { involvedObject?: { name?: string; kind?: string } },
  input: EventSelectorInput,
  relatedPods: readonly string[],
): boolean {
  const involved = event.involvedObject || {}
  if (input.scope === 'resource') return involved.name === input.name && involved.kind === input.kind
  if (involved.kind !== 'Pod') return false
  if (input.pod?.trim()) return involved.name === input.pod.trim()
  return Boolean(involved.name) && relatedPods.includes(String(involved.name))
}

/** The event types a filter offers, with "all" as the default. */
export const EVENT_TYPES = [
  {
    value: '',
    get label() {
      return msg('全部类型')
    },
  },
  {
    value: 'Warning',
    get label() {
      return msg('仅 Warning')
    },
  },
  {
    value: 'Normal',
    get label() {
      return msg('仅 Normal')
    },
  },
] as const

/** Keeps only the requested type; an empty filter keeps everything. */
export function filterEventType<T extends { type?: string }>(events: T[], type: string): T[] {
  if (!type) return events
  return events.filter((event) => (event.type || 'Normal') === type)
}

/** The refresh intervals the event list offers. */
export const EVENT_REFRESH_INTERVALS = [
  {
    get label() {
      return msg('关闭')
    },
    value: 0,
  },
  {
    get label() {
      return msg('10 秒')
    },
    value: 10_000,
  },
  {
    get label() {
      return msg('30 秒')
    },
    value: 30_000,
  },
  {
    get label() {
      return msg('1 分钟')
    },
    value: 60_000,
  },
] as const

/**
 * The key a fixed event row carries.
 *
 * The same event is emitted repeatedly and the API keeps one row with an
 * increasing `count`; `metadata.uid` is stable across those updates while
 * `metadata.name` is generated and changes when a new event replaces an expired
 * one.
 */
export function eventRowKey(event: { metadata?: { uid?: string; name?: string } }): string {
  return event.metadata?.uid || event.metadata?.name || ''
}

/**
 * The CronJob task list.
 *
 * The Vue page let an operator filter the tasks a CronJob produced (all /
 * completed / running / failed), drill from a task into the Pods it ran, and
 * delete one task's history. The React page lists the tasks with no filter and
 * no per-row action, so a CronJob that has produced two hundred tasks is a wall
 * of rows with no way to see the failures.
 */

export type JobState = 'all' | 'completed' | 'running' | 'failed'

export const JOB_STATES: Array<{ value: JobState; label: string }> = [
  {
    value: 'all',
    get label() {
      return msg('全部任务')
    },
  },
  {
    value: 'completed',
    get label() {
      return msg('已完成')
    },
  },
  {
    value: 'running',
    get label() {
      return msg('执行中')
    },
  },
  {
    value: 'failed',
    get label() {
      return msg('失败')
    },
  },
]

/** Which bucket a task falls into, from the phase `jobPhase` reads. */
export function jobState(phase: string | undefined): Exclude<JobState, 'all'> {
  if (phase === 'Complete' || phase === 'Completed') return 'completed'
  if (phase === 'Failed') return 'failed'
  return 'running'
}

/** Keeps the tasks in the requested bucket; `all` keeps everything. */
export function filterJobs<T extends Record<string, unknown>>(jobs: T[], state: JobState, phaseOf: (job: T) => string | undefined): T[] {
  if (state === 'all') return jobs
  return jobs.filter((job) => jobState(phaseOf(job)) === state)
}

/** The confirmation a task deletion asks, which deletes history rather than work. */
export function deleteJobMessage(jobName: string): string {
  return msg('删除任务 {{0}} 会同时删除它产生的 Pod 与执行记录，无法恢复；CronJob 仍会按计划创建下一次任务。确定删除吗？', jobName)
}
