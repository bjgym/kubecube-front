import { describe, expect, it } from 'vitest'
import { containerPorts, containerState, podContainerRows, podHasRestartLoop } from '@/domain/pod-containers'
import type { KubeResource } from '@/types/api'

const pod = {
  metadata: { name: 'shop-web-00-x' },
  spec: {
    initContainers: [{ name: 'init-db', image: 'busybox:1.36', resources: { requests: { cpu: '100m' } } }],
    containers: [
      {
        name: 'app',
        image: 'shop/web:1.4',
        resources: { requests: { cpu: '500m', memory: '512Mi' }, limits: { cpu: '1', memory: '1Gi' } },
      },
    ],
  },
  status: {
    initContainerStatuses: [{ name: 'init-db', ready: false, restartCount: 3, state: { waiting: { reason: 'CrashLoopBackOff' } } }],
    containerStatuses: [{ name: 'app', ready: true, restartCount: 0, state: { running: { startedAt: '2026-01-01T00:00:00Z' } } }],
  },
} as unknown as KubeResource

describe('pod container rows', () => {
  it('lists init containers before regular ones, each with its own type', () => {
    const rows = podContainerRows(pod)
    expect(rows.map((row) => [row.name, row.kind])).toEqual([
      ['init-db', 'Init'],
      ['app', '业务'],
    ])
  })

  it('reads the memory request and limit the Vue table showed', () => {
    const app = podContainerRows(pod).find((row) => row.name === 'app')!
    expect(app.cpuRequest).toBe('500m')
    expect(app.cpuLimit).toBe('1')
    expect(app.memoryRequest).toBe('512Mi')
    expect(app.memoryLimit).toBe('1Gi')
  })

  it('reads readiness and the restart count from the matching status', () => {
    const rows = podContainerRows(pod)
    expect(rows.find((row) => row.name === 'init-db')?.restarts).toBe(3)
    expect(rows.find((row) => row.name === 'init-db')?.ready).toBe(false)
    expect(rows.find((row) => row.name === 'app')?.ready).toBe(true)
  })

  it('states the state word from the kubelet status', () => {
    expect(containerState({ state: { running: {} } })).toBe('Running')
    expect(containerState({ state: { waiting: { reason: 'CrashLoopBackOff' } } })).toBe('CrashLoopBackOff')
    expect(containerState({ state: { terminated: { reason: 'Completed' } } })).toBe('Completed')
    expect(containerState({})).toBe('Unknown')
  })

  it('shows a dash for an unset resource and zero for a container with no status', () => {
    const bare = { metadata: { name: 'p' }, spec: { containers: [{ name: 'c' }] } } as unknown as KubeResource
    const row = podContainerRows(bare)[0]!
    expect(row.cpuRequest).toBe('—')
    expect(row.restarts).toBe(0)
    expect(row.state).toBe('Unknown')
  })

  it('flags a Pod with a container that is restarting and not ready', () => {
    expect(podHasRestartLoop(pod)).toBe(true)
    expect(podHasRestartLoop({ metadata: { name: 'p' }, spec: { containers: [{ name: 'c' }] } } as unknown as KubeResource)).toBe(false)
  })
})

describe('container ports', () => {
  it('lists the declared ports with their names and protocols', () => {
    const rows = containerPorts({ ports: [{ name: 'http', containerPort: 8080, protocol: 'TCP' }, { containerPort: 9090 }] })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ name: 'http', port: 8080, protocol: 'TCP' })
    // A container port with no protocol is TCP, the Kubernetes default.
    expect(rows[1]).toEqual({ name: '', port: 9090, protocol: 'TCP' })
  })

  it('carries a host port only when one is published', () => {
    expect(containerPorts({ ports: [{ containerPort: 80, hostPort: 8080 }] })[0]!.hostPort).toBe(8080)
    expect(containerPorts({ ports: [{ containerPort: 80, hostPort: 0 }] })[0]!.hostPort).toBeUndefined()
  })

  it('returns nothing for a container with no ports or a malformed entry', () => {
    expect(containerPorts(undefined)).toEqual([])
    expect(containerPorts({})).toEqual([])
    expect(containerPorts({ ports: [{ name: 'broken' }] })).toEqual([])
  })
})
