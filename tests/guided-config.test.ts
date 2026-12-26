import { describe, it, expect } from 'vitest'
import { getResourceConfig } from '@/config/resources'
import { guideIssue, formObject, guideState } from '@/domain/guided-editor'
import { parseLogSample } from '@/domain/logconfig-form'
import { ingressMappings } from '@/domain/ingress'
import type { KubeResource } from '@/types/api'
function edit(key: string, fields: Partial<KubeResource>) {
  const config = getResourceConfig(key)!
  const source = { metadata: { name: 'test', namespace: 'ns' }, ...fields }
  const state = guideState(config, source, 'ns')
  return { state, issue: () => guideIssue(config, state, source), result: () => formObject(config, state, source) }
}
describe('configuration and networking fields', () => {
  it('keeps named and numeric Service targets and removes inappropriate fields for ExternalName', () => {
    const ports = [
      { name: 'http', port: 80, targetPort: 'http', appProtocol: 'http' },
      { name: 'api', port: 81, targetPort: 8080 },
    ]
    const { state, issue, result } = edit('services', { spec: { ports, selector: { app: 'api' }, clusterIP: '10.1.2.3' } })
    expect(state.service?.servicePorts[0]?.targetPort).toBe('http')
    state.base.labels = [{ key: 'test', value: 'changed' }]
    expect(result().spec?.ports).toEqual(ports)
    state.service!.serviceType = 'ExternalName'
    expect(issue()?.target).toBe('external-name')
    state.service!.serviceExternalName = 'external.example'
    expect(result().spec).toEqual({ type: 'ExternalName', externalName: 'external.example' })
  })
  it('keeps an unspecified IngressClass, named backend ports and separate TLS certificates', () => {
    const rules = ['a.example', 'b.example'].map((host) => ({
      host,
      http: { paths: [{ path: '/', backend: { service: { name: 'svc', port: { name: 'http' } } } }] },
    }))
    const tls = rules.map((r) => ({ hosts: [r.host], secretName: r.host + '-cert' }))
    const { state, issue, result } = edit('ingresses', { spec: { rules, tls } })
    expect(state.ingress.className).toBe('')
    expect(state.ingress.rules[0]!.paths[0]!.servicePort).toBe('http')
    expect(ingressMappings(result().spec!)).toEqual([
      'a.example · / · svc · http · a.example-cert',
      'b.example · / · svc · http · b.example-cert',
    ])
    state.ingress.rules[1]!.host = 'c.example'
    expect(result().spec).not.toHaveProperty('ingressClassName')
    expect(result().spec?.rules).toEqual([rules[0], { ...rules[1], host: 'c.example' }])
    state.ingress.tls[1]!.secretName = ''
    expect(issue()?.target).toBe('tls-1')
  })
  it('keeps access modes and the bound volume on resize', () => {
    const spec = { accessModes: ['ReadWriteOnce', 'ReadWriteMany'], volumeName: 'pv-1', resources: { requests: { storage: '10Gi' } } }
    const { state, result } = edit('persistentvolumeclaims', { spec })
    state.pvc.storage = '20Gi'
    expect(result().spec).toEqual({ ...spec, resources: { requests: { storage: '20Gi' } } })
  })
  it('preserves file formatting and rejects empty or duplicate keys', () => {
    const { state, issue, result } = edit('configmaps', { data: { config: 'abc' } })
    state.data.push({ key: 'config', value: 'foo: 1\n  bar:\n    baz\n' })
    expect(issue()?.message).toContain('重复')
    state.data[1]!.key = ''
    expect(issue()?.message).toContain('键名')
    state.data[1]!.key = 'second'
    expect(issue()).toBeUndefined()
    expect(result().data?.second).toBe(state.data[1]!.value)
  })
  it('handles keep, replace, empty, delete without exposing unchanged values', () => {
    const { state, result } = edit('secrets', { type: 'Opaque', data: { a: 'YQ==', b: 'Yg==', c: 'Yw==', d: 'ZA==' } })
    const rows = state.secret!.data
    expect(rows.map((r) => r.value)).toEqual(['', '', '', ''])
    rows[0]!.intent = 'keep'
    rows[1]!.intent = 'replace'
    rows[1]!.value = 'updated'
    rows[2]!.intent = 'empty'
    rows[3]!.intent = 'delete'
    expect(result().data).toEqual({ a: 'YQ==', b: 'Yg==', c: 'Yw==' })
    expect(result().stringData).toEqual({ b: 'updated', c: '' })
  })
  it('leaves TLS bytes untouched on label changes', () => {
    const data = { 'tls.crt': btoa('cert'), 'tls.key': btoa('private') }
    const { state, result } = edit('secrets', { type: 'kubernetes.io/tls', data })
    state.base.labels = [{ key: 'env', value: 'test' }]
    expect(result().data).toEqual(data)
    expect(result()).not.toHaveProperty('stringData')
  })
  it('retains other registries and unrecognized configuration', () => {
    const docker = { auths: { first: { username: 'me', password: 'old', extension: true }, other: { auth: 'YQ==' } }, credsStore: 'store' }
    const { state, result } = edit('secrets', {
      type: 'kubernetes.io/dockerconfigjson',
      data: { '.dockerconfigjson': btoa(JSON.stringify(docker)) },
    })
    state.secret!.registryPassword = 'new'
    expect(JSON.parse((result().stringData as Record<string, string>)['.dockerconfigjson']!)).toMatchObject({
      ...docker,
      auths: { ...docker.auths, first: { ...docker.auths.first, password: 'new' } },
    })
  })
  it('preserves all collection paths and inputs and blocks invalid logging settings', () => {
    const inputs = [
      { name: 'a', paths: ['/a', '/b'], containerName: 'web', cleanLogs: { retainDays: 3 }, custom: true },
      { name: 'b', paths: ['/c'], containerName: 'worker' },
    ]
    const spec = { inputs, labelSelector: { app: ['web', 'worker'] } }
    const { state, result, issue } = edit('logconfigs', { spec })
    const form = state.logConfig
    form.retainDays = 6
    expect(result().spec).toEqual({ ...spec, inputs: [{ ...inputs[0], cleanLogs: { retainDays: 6 } }, inputs[1]] })
    form.path = ''
    expect(issue()?.target).toBe('log-file')
    form.path = '/a'
    form.multilineActive = true
    expect(issue()?.target).toBe('log-pattern')
    form.multilinePattern = '^\\{'
    form.ignoreOlder = 'never'
    expect(issue()?.target).toBe('log-duration')
    form.ignoreOlder = '6h'
    form.fields = [{ key: 'level', value: 'json.level' }]
    expect(issue()).toBeUndefined()
    expect(parseLogSample(form, '{"level":\n"info"}\n{"level":"error"}').map((row) => row.fields.level)).toEqual(['info', 'error'])
  })
})
