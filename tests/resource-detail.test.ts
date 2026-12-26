import { describe, expect, it } from 'vitest'
import {
  appendLogPage,
  logRequest,
  planExternalPorts,
  externalPortError,
  findContainer,
  commandPreview,
  containerImports,
} from '@/domain/resource-detail'
import type { PodLogDetails } from '@/api/resource'

function page(from: number, to: number, ...lines: number[]): PodLogDetails {
  return {
    info: { podName: 'pod', containerName: 'web' },
    selection: { referencePoint: { timestamp: 'base', lineNum: 0 }, offsetFrom: from, offsetTo: to, logFilePosition: 'end' },
    logs: lines.map((n) => ({ timestamp: String(n), content: String(n) })),
  }
}
describe('resource detail actions', () => {
  it('advances each cursor and merges a polling update after two previous pages', () => {
    const latest = page(-500, 0, 5, 6)
    expect(logRequest('older', 'web', latest, false)).toMatchObject({ offsetFrom: -1000, offsetTo: -500 })
    let current = appendLogPage(latest, page(-1000, -500, 3, 4, 5), 'older')
    expect(logRequest('older', 'web', current, false)).toMatchObject({ offsetFrom: -1500, offsetTo: -1000 })
    current = appendLogPage(current, page(-1500, -1000, 1, 2, 3), 'older')
    expect(logRequest('newer', 'web', current, false)).toMatchObject({ offsetFrom: 0, offsetTo: 500 })
    current = appendLogPage(current, page(-490, 10, 5, 6, 7), 'newer')
    expect(current.logs.map((l) => l.content)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
    expect(logRequest('older', 'web', current, true)).toMatchObject({ offsetFrom: -2000, offsetTo: -1500, previous: true })
    expect(logRequest('newer', 'web', current, false)).toMatchObject({ offsetFrom: 10, offsetTo: 510 })
  })
  it('distinguishes disabled writes, explicit mapping removal, malformed edits and conflicts', () => {
    const ports = [
      { protocol: 'TCP', servicePort: 8080, externalPort: 31000 },
      { protocol: 'UDP', servicePort: 8081, externalPort: 32000 },
    ]
    expect(planExternalPorts([], {}, true).canSave).toBe(false)
    expect(planExternalPorts(ports, {}, true).canSave).toBe(false)
    const off = { 'TCP:8080': { enabled: false }, 'UDP:8081': { enabled: false } }
    expect(planExternalPorts(ports, off, true)).toMatchObject({ canSave: true, removed: ports })
    expect(planExternalPorts(ports, off, false).canSave).toBe(false)
    for (const externalPort of [80, 443, 0, undefined, 65536, 32000]) {
      const plan = planExternalPorts(ports, { 'TCP:8080': { externalPort } }, true)
      expect(plan.canSave).toBe(false)
      expect(plan.issues[0]).toBeTruthy()
    }
    for (const [error, label] of [
      ['provided port is already allocated', '占用'],
      ['port is not in the valid range', '范围'],
      ['403 Forbidden', '权限'],
      ['cannot find tcp configmap', '依赖'],
    ] as const)
      expect(externalPortError(new Error(error))).toContain(label)
  })
  it('selects init spec/status separately and shows args and imported references', () => {
    const init = {
      name: 'loader',
      image: 'init',
      args: ['x', '', ' value '],
      envFrom: [{ configMapRef: { name: 'map' }, prefix: 'WEB_' }, { secretRef: { name: 'token', optional: true } }],
    }
    const status = { name: 'loader', restartCount: 3, state: { terminated: { reason: 'Error' } } }
    const pod = {
      metadata: { name: 'one' },
      spec: { containers: [{ name: 'loader', image: 'web' }], initContainers: [init] },
      status: { initContainerStatuses: [status] },
    }
    expect(findContainer(pod, 'loader', 'Init')).toEqual({ container: init, kind: 'Init', status })
    expect(findContainer(pod, 'loader', '业务').container?.image).toBe('web')
    expect(findContainer(pod, 'missing', 'Init').container).toBeUndefined()
    expect(commandPreview(init)).toBe('args = ["x",""," value "]')
    expect(containerImports(init)).toMatchObject([
      { resource: 'configmaps', name: 'map', prefix: 'WEB_' },
      { resource: 'secrets', name: 'token', optional: true },
    ])
  })
})
