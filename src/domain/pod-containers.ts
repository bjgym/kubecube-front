import type { KubeResource } from '@/types/api'

/**
 * The Pod detail's container table.
 *
 * The Vue page showed every container of a Pod -- init containers included --
 * with its type, its memory request and limit, whether it is ready and how many
 * times it restarted. The React page reads only `spec.containers`, so a Pod
 * whose init container is stuck shows a table with no trace of the container
 * that is holding it back, and a CrashLoopBackOff's restart count is not shown
 * at all.
 */

export interface PodContainerRow {
  name: string
  /** `Init` for an init container, `业务` for a regular one. */
  kind: 'Init' | '业务'
  image: string
  cpuRequest: string
  cpuLimit: string
  memoryRequest: string
  memoryLimit: string
  ready: boolean
  restarts: number
  /** The container's state word, from the status the kubelet wrote. */
  state: string
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function quantity(value: unknown): string {
  const text = String(value ?? '').trim()
  return text || '—'
}

/** The state word from a container status: running, waiting or terminated. */
export function containerState(status: Record<string, any>): string {
  const state = record(status.state)
  if (record(state.running).startedAt || Object.keys(state).includes('running')) return 'Running'
  if (record(state.waiting).reason || Object.keys(state).includes('waiting')) return String(record(state.waiting).reason || 'Waiting')
  if (record(state.terminated).reason || Object.keys(state).includes('terminated')) {
    const terminated = record(state.terminated)
    return String(terminated.reason || 'Terminated')
  }
  return 'Unknown'
}

/**
 * The rows a Pod's container table shows.
 *
 * The status is matched by name, which is the only key the kubelet guarantees:
 * an init container and a regular container may share a name across the two
 * lists, so the kind is part of the match.
 */
export function podContainerRows(pod: KubeResource): PodContainerRow[] {
  const spec = record(pod.spec)
  const status = record(pod.status)
  const initSpecs = Array.isArray(spec.initContainers) ? spec.initContainers.map(record) : []
  const mainSpecs = Array.isArray(spec.containers) ? spec.containers.map(record) : []
  const initStatuses = Array.isArray(status.initContainerStatuses) ? status.initContainerStatuses.map(record) : []
  const mainStatuses = Array.isArray(status.containerStatuses) ? status.containerStatuses.map(record) : []

  const build = (container: Record<string, any>, kind: PodContainerRow['kind'], statuses: Record<string, any>[]): PodContainerRow => {
    const name = String(container.name || '')
    const found = statuses.find((entry) => String(entry.name || '') === name)
    const requests = record(record(container.resources).requests)
    const limits = record(record(container.resources).limits)
    return {
      name,
      kind,
      image: String(container.image || '—'),
      cpuRequest: quantity(requests.cpu),
      cpuLimit: quantity(limits.cpu),
      memoryRequest: quantity(requests.memory),
      memoryLimit: quantity(limits.memory),
      ready: Boolean(found?.ready),
      // A container with no status yet has not restarted; its count is 0, not
      // unknown.
      restarts: Number(found?.restartCount ?? 0) || 0,
      state: found ? containerState(found) : 'Unknown',
    }
  }

  return [
    ...initSpecs.map((container) => build(container, 'Init', initStatuses)),
    ...mainSpecs.map((container) => build(container, '业务', mainStatuses)),
  ]
}

/** Whether any container of the Pod is restarting, which the page surfaces first. */
export function podHasRestartLoop(pod: KubeResource): boolean {
  return podContainerRows(pod).some((row) => row.restarts > 0 && !row.ready)
}

export interface ContainerPortRow {
  name: string
  port: number
  protocol: string
  /** `hostPort` is set only when the container publishes a port on the node. */
  hostPort?: number
}

/**
 * The ports a container declares.
 *
 * The Vue container detail page listed them (name, port, protocol); the React
 * page showed the container's image, command, environment, mounts and probes and
 * never its ports, so the one thing an operator checks before opening a
 * Service was the one thing missing.
 */
export function containerPorts(container: Record<string, any> | undefined): ContainerPortRow[] {
  const ports = Array.isArray(container?.ports) ? container.ports : []
  return ports
    .map((entry: unknown) => {
      const value = record(entry)
      const port = Number(value.containerPort)
      if (!Number.isFinite(port)) return null
      const row: ContainerPortRow = {
        name: String(value.name || ''),
        port,
        protocol: String(value.protocol || 'TCP'),
      }
      const hostPort = Number(value.hostPort)
      if (Number.isFinite(hostPort) && hostPort > 0) row.hostPort = hostPort
      return row
    })
    .filter((row): row is ContainerPortRow => row !== null)
}
