import { describe, expect, it } from 'vitest'
import { buildWorkloadSpec, restartPolicyFor } from '@/domain/workload-spec'
import { containerToForm, newContainer, newWorkloadPodForm, type ContainerForm } from '@/domain/workload'

function deployment(overrides: Partial<Parameters<typeof buildWorkloadSpec>[0]> = {}) {
  return buildWorkloadSpec({
    key: 'deployments',
    name: 'shop-web',
    replicas: 2,
    schedule: '0 2 * * *',
    containers: [{ ...newContainer(1), name: 'app', image: 'nginx:1.27' } as ContainerForm],
    pod: newWorkloadPodForm(),
    ...overrides,
  })
}

describe('guided workload spec', () => {
  it('writes a selector when creating and leaves the stored one alone when editing', () => {
    expect(deployment().selector).toEqual({ matchLabels: { app: 'shop-web' } })

    const existing = {
      selector: { matchLabels: { app: 'shop-web-v1', tier: 'web' } },
      template: { spec: { containers: [{ name: 'app', image: 'old' }] } },
    }
    const edited = deployment({ existingSpec: existing })
    expect(edited.selector).toEqual({ matchLabels: { app: 'shop-web-v1', tier: 'web' } })
  })

  it('keeps the Pod template annotations and labels an edit did not touch', () => {
    const existing = {
      template: {
        metadata: {
          labels: { app: 'shop-web', 'app.kubernetes.io/managed-by': 'kubecube' },
          annotations: { 'kubectl.kubernetes.io/restartedAt': '2026-12-01T00:00:00Z', 'sidecar.istio.io/inject': 'true' },
        },
        spec: { containers: [{ name: 'app', image: 'old', env: [{ name: 'MODE', value: 'prod' }] }] },
      },
    }
    const template = deployment({ existingSpec: existing }).template as Record<string, any>
    expect(template.metadata.annotations).toEqual({
      'kubectl.kubernetes.io/restartedAt': '2026-12-01T00:00:00Z',
      'sidecar.istio.io/inject': 'true',
    })
    expect(template.metadata.labels).toMatchObject({ app: 'shop-web', 'app.kubernetes.io/managed-by': 'kubecube' })
  })

  it('keeps Pod-level fields the wizard does not own', () => {
    const existing = {
      template: {
        spec: {
          serviceAccountName: 'shop',
          terminationGracePeriodSeconds: 40,
          containers: [{ name: 'app', image: 'old' }],
        },
      },
    }
    const template = deployment({ existingSpec: existing }).template as Record<string, any>
    expect(template.spec).toMatchObject({ serviceAccountName: 'shop', terminationGracePeriodSeconds: 40 })
  })

  it('writes the restart policy a Job needs and keeps the stored one when editing', () => {
    expect(restartPolicyFor('jobs')).toBe('Never')
    expect(restartPolicyFor('cronjobs')).toBe('OnFailure')
    expect(restartPolicyFor('deployments')).toBeUndefined()

    const job = buildWorkloadSpec({
      key: 'jobs',
      name: 'migrate',
      replicas: 1,
      schedule: '',
      containers: [{ ...newContainer(1), name: 'task', image: 'busybox' } as ContainerForm],
      pod: { ...newWorkloadPodForm(), jobBackoffLimit: 4 },
    })
    expect((job.template as Record<string, any>).spec.restartPolicy).toBe('Never')
    expect(job.backoffLimit).toBe(4)

    const cron = buildWorkloadSpec({
      key: 'cronjobs',
      name: 'nightly',
      replicas: 1,
      schedule: '0 2 * * *',
      containers: [{ ...newContainer(1), name: 'task', image: 'busybox' } as ContainerForm],
      pod: newWorkloadPodForm(),
    })
    const jobSpec = (cron.jobTemplate as Record<string, any>).spec as Record<string, any>
    expect(jobSpec.template.spec.restartPolicy).toBe('OnFailure')
  })

  it('never rewrites a stored restartPolicy the form cannot show', () => {
    const existing = { template: { spec: { restartPolicy: 'Always', containers: [{ name: 'task', image: 'old' }] } } }
    const job = buildWorkloadSpec({
      key: 'jobs',
      name: 'migrate',
      replicas: 1,
      schedule: '',
      containers: [{ ...newContainer(1), name: 'task', image: 'busybox' } as ContainerForm],
      pod: newWorkloadPodForm(),
      existingSpec: existing,
    })
    expect((job.template as Record<string, any>).spec.restartPolicy).toBe('Always')
  })

  it('carries the containers the form did not change, including their environment', () => {
    const existing = {
      template: { spec: { containers: [{ name: 'app', image: 'old', env: [{ name: 'MODE', value: 'prod' }] }] } },
    }
    const forms = [containerToForm({ name: 'app', image: 'old', env: [{ name: 'MODE', value: 'prod' }] }, 'normal')]
    const template = deployment({ containers: forms, existingSpec: existing }).template as Record<string, any>
    expect(template.spec.containers[0]).toMatchObject({ name: 'app', image: 'old', env: [{ name: 'MODE', value: 'prod' }] })
  })

  it('writes DaemonSet selectors on create too', () => {
    const daemonset = buildWorkloadSpec({
      key: 'daemonsets',
      name: 'node-agent',
      replicas: 1,
      schedule: '',
      containers: [{ ...newContainer(1), name: 'agent', image: 'agent:1' } as ContainerForm],
      pod: newWorkloadPodForm(),
    })
    expect(daemonset.selector).toEqual({ matchLabels: { app: 'node-agent' } })
    expect(daemonset).not.toHaveProperty('replicas')
  })

  it('builds the Deployment update strategy and the StatefulSet partition', () => {
    const strategy = deployment({ pod: { ...newWorkloadPodForm(), strategyType: 'Recreate' } }).strategy as Record<string, any>
    expect(strategy.type).toBe('Recreate')

    const statefulset = buildWorkloadSpec({
      key: 'statefulsets',
      name: 'db',
      replicas: 3,
      schedule: '',
      containers: [{ ...newContainer(1), name: 'db', image: 'postgres:16' } as ContainerForm],
      pod: {
        ...newWorkloadPodForm(),
        updateType: 'RollingUpdate',
        partition: 1,
        volumeClaimTemplates: [{ name: 'data', storageClassName: 'fast', storage: '20Gi', accessMode: 'ReadWriteOnce' }],
      },
    })
    expect((statefulset.updateStrategy as Record<string, any>).rollingUpdate.partition).toBe(1)
    expect((statefulset.volumeClaimTemplates as Array<Record<string, any>>)[0]).toEqual({
      metadata: { name: 'data' },
      spec: { storageClassName: 'fast', accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '20Gi' } } },
    })
  })

  it('serializes Pod-level volumes, secrets and scheduling fields', () => {
    const spec = deployment({
      pod: {
        ...newWorkloadPodForm(),
        volumes: [
          {
            name: 'data',
            type: 'persistentVolumeClaim',
            source: 'pvc-data',
            medium: '',
            sizeLimit: '',
            hostPathType: '',
            readOnly: false,
            optional: false,
            raw: {},
          },
        ],
        imagePullSecrets: ['registry-key'],
        nodeSelector: [{ key: 'kubernetes.io/os', value: 'linux' }],
        tolerations: [{ key: 'dedicated', operator: 'Exists', value: '', effect: 'NoSchedule' }],
        hostNetwork: true,
      },
    })
    const template = spec.template as Record<string, any>
    expect(template.spec.volumes).toEqual([{ name: 'data', persistentVolumeClaim: { claimName: 'pvc-data', readOnly: false } }])
    expect(template.spec.imagePullSecrets).toEqual([{ name: 'registry-key' }])
    expect(template.spec.nodeSelector).toEqual({ 'kubernetes.io/os': 'linux' })
    expect(template.spec.tolerations).toEqual([{ key: 'dedicated', operator: 'Exists', effect: 'NoSchedule' }])
    expect(template.spec.hostNetwork).toBe(true)
  })
})
