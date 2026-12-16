import { describe, expect, it } from 'vitest'
import {
  configFacts,
  containerResources,
  ingressFacts,
  jobPhase,
  podsForService,
  pvcFacts,
  serviceFacts,
  workloadFacts,
} from '@/domain/resource-facts'
import type { KubeResource } from '@/types/api'

function resource(spec: Record<string, any> = {}, status: Record<string, any> = {}, metadata: Record<string, any> = {}): KubeResource {
  return { metadata: { name: 'sample', ...metadata }, spec, status } as KubeResource
}

describe('jobPhase', () => {
  it('reads a Failed condition before falling back to succeeded', () => {
    expect(
      jobPhase(
        resource(
          {},
          {
            conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }],
            succeeded: 0,
            failed: 1,
          },
        ),
      ),
    ).toBe('Failed')
  })

  it('reads a Complete condition', () => {
    expect(jobPhase(resource({}, { conditions: [{ type: 'Complete', status: 'True' }], succeeded: 1 }))).toBe('Completed')
  })

  it('marks a job with only failed pods as failed, not running', () => {
    expect(jobPhase(resource({}, { failed: 1 }))).toBe('Failed')
  })

  it('marks a job with no outcome yet as running', () => {
    expect(jobPhase(resource({}, { active: 1 }))).toBe('Running')
  })

  it('keeps a partly finished parallel job running until it meets its target', () => {
    expect(jobPhase(resource({ completions: 3 }, { succeeded: 1, active: 2 }))).toBe('Running')
    expect(jobPhase(resource({ completions: 3, backoffLimit: 4 }, { succeeded: 3 }))).toBe('Completed')
  })
})

describe('workloadFacts', () => {
  it('shows replicas, strategy and selector for a Deployment', () => {
    const facts = workloadFacts(
      resource(
        { replicas: 3, strategy: { type: 'RollingUpdate' }, selector: { matchLabels: { app: 'shop-web' } } },
        { readyReplicas: 2, availableReplicas: 2 },
      ),
      'deployments',
    )
    expect(facts.map((fact) => fact.key)).toEqual(['replicas', 'available', 'strategy', 'selector'])
    expect(facts[0]!.value).toBe('2 / 3')
    expect(facts[3]!.value).toBe('app=shop-web')
  })

  it('shows job activity instead of replica counts', () => {
    const facts = workloadFacts(resource({ completions: 3, backoffLimit: 4 }, { succeeded: 1, failed: 0, active: 2 }), 'jobs')
    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'job', value: 'Running' }),
        expect.objectContaining({ key: 'succeeded', value: '1 / 3' }),
        expect.objectContaining({ key: 'failed' }),
      ]),
    )
  })

  it('shows the schedule and last run for a CronJob', () => {
    const facts = workloadFacts(
      resource({ schedule: '0 2 * * *', suspend: false }, { lastScheduleTime: '2026-12-14T02:00:00Z' }),
      'cronjobs',
    )
    expect(facts).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'schedule', value: '0 2 * * *' }), expect.objectContaining({ key: 'last' })]),
    )
  })

  it('shows QoS and placement for a Pod', () => {
    const facts = workloadFacts(resource({}, { qosClass: 'Burstable', nodeName: 'worker-1', phase: 'Running' }), 'pods')
    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'qos', value: 'Burstable' }),
        expect.objectContaining({ key: 'node', value: 'worker-1' }),
      ]),
    )
  })
})

describe('service facts', () => {
  it('states the type, the cluster IP and the selector', () => {
    expect(serviceFacts(resource({ type: 'ClusterIP', clusterIP: '192.0.2.1', selector: { app: 'shop-web' } }))).toEqual([
      { key: 'type', label: '服务类型', value: 'ClusterIP' },
      { key: 'clusterIP', label: 'ClusterIP', value: '192.0.2.1' },
      { key: 'selector', label: '选择器', value: 'app=shop-web' },
    ])
  })

  it('finds the Pods a Service selects instead of returning its own children', () => {
    const service = resource({ selector: { app: 'shop-web' } })
    const pods = [
      resource({}, {}, { name: 'shop-web-1', labels: { app: 'shop-web' } }),
      resource({}, {}, { name: 'other-1', labels: { app: 'other' } }),
    ]
    expect(podsForService(service, pods).map((pod) => pod.metadata.name)).toEqual(['shop-web-1'])
    expect(podsForService(resource({ selector: {} }), pods)).toEqual([])
  })
})

describe('pvc, config and ingress facts', () => {
  it('shows the bound volume and the resolved capacity', () => {
    const facts = pvcFacts(
      resource(
        { volumeName: 'pvc-123', accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '10Gi' } } },
        { capacity: { storage: '10Gi' }, phase: 'Bound', accessModes: ['ReadWriteOnce'] },
      ),
    )
    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'volume', value: 'pvc-123' }),
        expect.objectContaining({ key: 'phase', value: 'Bound' }),
      ]),
    )
  })

  it('counts the keys a config object holds', () => {
    const configMap = { metadata: { name: 'app-config' }, data: { a: '1', b: '2' } } as unknown as KubeResource
    expect(configFacts(configMap, 'configmaps')).toEqual([
      { key: 'keys', label: '键数量', value: '2' },
      { key: 'immutable', label: '不可变', value: '否' },
    ])
  })

  it('shows the Ingress class, hosts and TLS count', () => {
    const facts = ingressFacts(
      resource({
        ingressClassName: 'nginx',
        rules: [{ host: 'shop.example.com', http: { paths: [{ path: '/' }, { path: '/api' }] } }],
        tls: [{ hosts: ['shop.example.com'] }],
      }),
    )
    expect(facts).toEqual([
      { key: 'class', label: 'Ingress Class', value: 'nginx' },
      { key: 'hosts', label: '域名', value: 'shop.example.com' },
      { key: 'paths', label: '路径数量', value: '2' },
      { key: 'tls', label: 'TLS 条目', value: '1' },
    ])
  })
})

describe('containerResources', () => {
  it('shows requests beside limits', () => {
    expect(containerResources({ resources: { requests: { cpu: '500m', memory: '512Mi' }, limits: { cpu: '1' } } })).toBe(
      'CPU 500m / 1 · 内存 512Mi / —',
    )
  })
})
