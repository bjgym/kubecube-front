import { describe, it, expect, vi } from 'vitest'
import { getResourceConfig } from '@/config/resources'
import { guideIssue, formObject, readEditorSource, guideState, renameResource } from '@/domain/guided-editor'
import { cronPreview } from '@/domain/cron-preview'
import { newContainer, podFormFromSpec, buildAffinity, buildContainer, containerToForm, newWorkloadPodForm } from '@/domain/workload'
import { cpuSummary, probeIssue, workloadIssue } from '@/domain/workload-checks'
import { readResourcePages } from '@/domain/resource-pages'
import { resourceApi } from '@/api/resource'
import { toYAML } from '@/utils/yaml'

const deployment = getResourceConfig('deployments')!
const cron = getResourceConfig('cronjobs')!
const web = {
  name: 'web',
  image: 'nginx',
  ports: [{ name: 'admin', hostPort: 1234, containerPort: 80 }],
  args: ['  one ', '', 'two'],
  resources: { requests: { cpu: '500m', memory: '2Gi' }, limits: { cpu: '1' } },
  securityContext: { privileged: false },
}
const template = {
  metadata: { labels: { app: 'web-component' }, annotations: { 'custom.domain/id': 'keep' } },
  spec: {
    containers: [web],
    initContainers: [{ name: 'init', image: 'tool', imagePullPolicy: 'Always', envFrom: [{ secretRef: { name: 'source' } }] }],
    serviceAccountName: 'svc',
  },
}
const base = {
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: 'gateway', namespace: 'ns', labels: { owner: 'ann' } },
  spec: { selector: { matchLabels: { app: 'web-component' } }, template, progressDeadlineSeconds: 60 },
}
describe('guided resource drafts', () => {
  it('preserves two consecutive mode switches and independent labels', () => {
    const state = guideState(deployment, undefined, 'ns')
    Object.assign(state, renameResource(state, 'ux-demo'))
    expect(guideIssue(deployment, state)).toBeUndefined()
    const first = formObject(deployment, state)
    expect(first).toMatchObject({
      metadata: { name: 'ux-demo', labels: { app: 'ux-demo' } },
      spec: { selector: { matchLabels: { app: 'ux-demo' } }, template: { metadata: { labels: { app: 'ux-demo' } } } },
    })
    let draft = readEditorSource(deployment, toYAML(base), 'ns')
    for (let i = 0; i < 2; i++) {
      const editor = guideState(deployment, draft, 'ns')
      editor.containers[0]!.image = 'nginx:' + i
      draft = readEditorSource(deployment, toYAML(formObject(deployment, editor, draft, false)), 'ns')
    }
    expect(draft).toEqual({
      ...base,
      spec: { ...base.spec, template: { ...template, spec: { ...template.spec, containers: [{ ...web, image: 'nginx:1' }] } } },
    })
  })
  it('rejects identity changes and malformed drafts before replacing form state', () => {
    expect(() => readEditorSource(deployment, 'metadata: [', 'ns')).toThrow()
    expect(() => readEditorSource(deployment, toYAML(base), 'other')).toThrow(/命名空间/)
    expect(() => readEditorSource(deployment, toYAML({ ...base, metadata: { ...base.metadata, name: 'copy' } }), 'ns', base)).toThrow(
      /名称/,
    )
  })
  it('distinguishes cleared ports and request fields from retained resources', () => {
    const form = containerToForm(web, 'normal')
    expect(buildContainer(form, web)).toEqual(web)
    expect(cpuSummary([form], 3)).toContain('1500m')
    Object.assign(form, { ports: [], cpuRequest: '', cpuLimit: '', args: 'one\n\n two ' })
    const next = buildContainer(form, web)
    expect(next).not.toHaveProperty('ports')
    expect(next.resources).toEqual({ requests: { memory: '2Gi' }, limits: {} })
    expect(next.args).toEqual(['one', '', ' two '])
  })
  it('points to the offending container, mount, probe and toleration', () => {
    const app = { ...newContainer(), image: 'nginx' }
    const pod = newWorkloadPodForm()
    const check = () => workloadIssue('deployments', [app], pod)
    expect(workloadIssue('deployments', [{ ...app, kind: 'init' }], pod)?.target).toBe('add-container')
    expect(workloadIssue('deployments', [app, app], pod)?.target).toBe('container-1')
    app.mounts.push({ mountPath: '', volumeName: 'a', subPath: '', readOnly: false })
    expect(check()).toMatchObject({ target: 'mount-0-0', panel: '0' })
    app.mounts = []
    app.startup = { ...app.startup, enabled: true, method: 'exec', command: 'sh\n-c\nexit 0', successThreshold: 2 }
    expect(probeIssue(app.startup, false)).toContain('阈值')
    app.startup.successThreshold = 1
    expect(buildContainer(app)).toMatchObject({ startupProbe: { exec: { command: ['sh', '-c', 'exit 0'] } } })
    pod.tolerations = [{ key: '', operator: 'Equal', value: '', effect: '' }]
    expect(check()?.target).toBe('toleration-0')
    pod.tolerations[0]!.operator = 'Exists'
    expect(check()).toBeUndefined()
  })
  it('round trips soft node, Pod and anti-affinity', () => {
    const matchExpressions = [{ key: 'region', operator: 'In', values: ['eu', 'us'] }]
    const preferredDuringSchedulingIgnoredDuringExecution = [
      { weight: 60, podAffinityTerm: { topologyKey: 'zone', namespaces: ['services', 'ns'], labelSelector: { matchExpressions } } },
    ]
    const affinity = {
      nodeAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 80, preference: { matchExpressions } }] },
      podAffinity: { preferredDuringSchedulingIgnoredDuringExecution },
      podAntiAffinity: { preferredDuringSchedulingIgnoredDuringExecution },
    }
    expect(buildAffinity(podFormFromSpec({ affinity }, {}, 'deployments'))).toEqual(affinity)
  })
  it('removes obsolete rolling update knobs and preserves zero and percentages', () => {
    const draft = {
      ...base,
      spec: { ...base.spec, strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 0, maxSurge: '20%' } } },
    }
    const state = guideState(deployment, draft, 'ns')
    expect(state.pod.maxUnavailable).toBe('0')
    state.pod.strategyType = 'Recreate'
    expect(formObject(deployment, state, draft).spec?.strategy).toEqual({ type: 'Recreate' })
    state.pod.strategyType = 'RollingUpdate'
    expect(formObject(deployment, state, draft).spec?.strategy).toEqual(draft.spec.strategy)
  })
  it('updates CronJob policy fields and keeps template and retry controls', () => {
    const draft = {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: base.metadata,
      spec: { schedule: '0 2 * * *', jobTemplate: { metadata: { annotations: { key: 'keep' } }, spec: { template, backoffLimit: 6 } } },
    }
    const state = guideState(cron, draft, 'ns')
    state.schedule = '0 9 * * *'
    expect(formObject(cron, state, draft).spec).toEqual({ ...draft.spec, schedule: state.schedule })
    Object.assign(state.pod, {
      cronConcurrencyPolicy: 'Forbid',
      cronSuspend: true,
      cronSuccessfulHistoryLimit: 0,
      cronFailedHistoryLimit: 6,
      jobCompletions: 8,
      jobParallelism: 4,
      jobActiveDeadlineSeconds: 60,
    })
    expect(formObject(cron, state, draft).spec).toMatchObject({
      concurrencyPolicy: 'Forbid',
      suspend: true,
      successfulJobsHistoryLimit: 0,
      failedJobsHistoryLimit: 6,
      jobTemplate: { spec: { template, completions: 8, parallelism: 4, activeDeadlineSeconds: 60 } },
    })
  })
  it('predicts the next matching wall time, including weekdays and offsets', () => {
    const now = new Date('2026-01-09T23:45:42Z')
    expect(cronPreview('*/15 * * * *', 'UTC', now)).toContain('2026-01-10 00:00')
    expect(cronPreview('0 9 * * MON-FRI', 'Asia/Shanghai', now)).toContain('2026-01-12 09:00')
    expect(cronPreview('60 * * * *', 'UTC', now)).toBeUndefined()
  })
  it('reads ownership candidates beyond the first 500 rows', async () => {
    const list = vi
      .spyOn(resourceApi, 'list')
      .mockResolvedValueOnce({ items: Array.from({ length: 500 }, (_, i) => ({ metadata: { name: 'other-' + i } })), total: 501 })
      .mockResolvedValueOnce({ items: [base], total: 501 })
    try {
      const rows = await readResourcePages(deployment, { cluster: 'c', namespace: 'ns' })
      expect(rows[500]).toEqual(base)
      expect(list.mock.calls[1]?.[2]?.pageNum).toBe(2)
    } finally {
      list.mockRestore()
    }
  })
})
