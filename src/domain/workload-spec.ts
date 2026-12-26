import type { KubeResource } from '@/types/api'
import { buildAffinity, buildContainer, buildPodVolumes, toToleration, type ContainerForm, type WorkloadPodForm } from './workload'

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

const WORKLOAD_KEYS = ['deployments', 'statefulsets', 'daemonsets', 'cronjobs', 'jobs']

export function isWorkloadKey(key: string): boolean {
  return WORKLOAD_KEYS.includes(key)
}

/** The Pod template's restart policy: Jobs never restart in place, CronJob pods retry on failure. */
export function restartPolicyFor(key: string): string | undefined {
  if (key === 'jobs') return 'Never'
  if (key === 'cronjobs') return 'OnFailure'
  return undefined
}

/**
 * The creation-time selector.
 *
 * Only a create writes it: the pods a workload owns are selected by whatever
 * `spec.selector` already says, and a Service may already be pointing at that
 * selector. Rewriting `matchLabels` on edit detaches the running Pods from the
 * workload and breaks every Service that selected them.
 */
export function selectorFor(key: string, name: string): Record<string, unknown> | undefined {
  if (key === 'cronjobs' || key === 'jobs') return undefined
  return { matchLabels: { app: name } }
}

export interface WorkloadTemplateInput {
  key: string
  name: string
  containers: ContainerForm[]
  /**
   * The Pod-level settings the wizard currently shows. Omitted means the
   * editor has no Pod controls for this kind, in which case the stored
   * volumes, secrets, node selector, tolerations, affinity and hostNetwork are
   * left untouched rather than being cleared by a form that never showed them.
   */
  pod?: WorkloadPodForm
  existingSpec?: Record<string, any>
  existing?: KubeResource
}

/**
 * Builds the Pod template.
 *
 * `existing` carries the template's own metadata: Pod annotations such as
 * `kubectl.kubernetes.io/restartedAt` or a mesh sidecar's injection marker live
 * there, and rewriting it to `{ labels: { app } }` deleted them on every edit.
 * The containers and the Pod-level settings are merged over the stored spec so
 * fields the wizard does not show survive.
 */
export function buildPodTemplate({ key, name, containers, pod, existingSpec }: WorkloadTemplateInput): Record<string, any> {
  const template = record(key === 'cronjobs' ? existingSpec?.jobTemplate?.spec?.template : existingSpec?.template)
  const podSpec = record(template.spec)
  const existingContainers = Array.isArray(podSpec.containers) ? (podSpec.containers as Record<string, any>[]) : []
  const existingInitContainers = Array.isArray(podSpec.initContainers) ? (podSpec.initContainers as Record<string, any>[]) : []

  const merged = (kind: 'normal' | 'init') => {
    const forms = containers.filter((container) => container.kind === kind)
    const source = kind === 'init' ? existingInitContainers : existingContainers
    return forms.map((container) =>
      buildContainer(
        container,
        source.find((item) => item.name === container.name),
      ),
    )
  }

  const spec: Record<string, any> = {
    ...podSpec,
    containers: merged('normal'),
  }
  const initContainers = merged('init')
  if (initContainers.length) spec.initContainers = initContainers
  else delete spec.initContainers

  if (pod) {
    const volumes = buildPodVolumes(pod.volumes)
    if (volumes.length) spec.volumes = volumes
    else delete spec.volumes

    if (pod.imagePullSecrets.length) spec.imagePullSecrets = pod.imagePullSecrets.filter(Boolean).map((secret) => ({ name: secret }))
    else delete spec.imagePullSecrets

    const nodeSelector = Object.fromEntries(pod.nodeSelector.filter((row) => row.key).map((row) => [row.key, row.value]))
    if (Object.keys(nodeSelector).length) spec.nodeSelector = nodeSelector
    else delete spec.nodeSelector

    const tolerations = toToleration(pod.tolerations)
    if (tolerations.length) spec.tolerations = tolerations
    else delete spec.tolerations

    const affinity = buildAffinity(pod)
    if (affinity) spec.affinity = affinity
    else delete spec.affinity

    if (pod.hostNetwork) spec.hostNetwork = true
    else delete spec.hostNetwork
  }

  // A stored value wins: the wizard has no control for it, so it must not
  // change. Otherwise the kind's default applies.
  const restartPolicy = String(podSpec.restartPolicy || '') || restartPolicyFor(key)
  if (restartPolicy) spec.restartPolicy = restartPolicy
  else delete spec.restartPolicy

  return {
    ...template,
    metadata: {
      ...record(template.metadata),
      labels: record(template.metadata).labels ?? { app: name },
    },
    spec,
  }
}

export interface WorkloadSpecInput extends WorkloadTemplateInput {
  replicas: number
  schedule: string
}

/**
 * Builds a workload's `spec` from the guided form.
 *
 * Every field the wizard does not own is carried through from `existingSpec`;
 * the four kinds of body (Deployment/StatefulSet/DaemonSet, Job, CronJob) each
 * merge over their own source object instead of being rebuilt from scratch.
 */
export function buildWorkloadSpec(input: WorkloadSpecInput): Record<string, any> {
  const { key, name, replicas, schedule } = input
  const existingSpec = record(input.existingSpec)
  const template = buildPodTemplate(input)

  if (key === 'cronjobs') {
    const jobTemplate = record(existingSpec.jobTemplate)
    const jobSpec: Record<string, any> = { ...record(jobTemplate.spec), template }
    if (input.pod) applyJobNumbers(jobSpec, input.pod)
    return {
      ...existingSpec,
      schedule,
      ...(input.pod
        ? {
            concurrencyPolicy: input.pod.cronConcurrencyPolicy,
            suspend: input.pod.cronSuspend,
            successfulJobsHistoryLimit: input.pod.cronSuccessfulHistoryLimit,
            failedJobsHistoryLimit: input.pod.cronFailedHistoryLimit,
          }
        : {}),
      jobTemplate: { ...jobTemplate, spec: jobSpec },
    }
  }

  if (key === 'jobs') {
    const jobSpec: Record<string, any> = { ...existingSpec, template }
    if (input.pod) applyJobNumbers(jobSpec, input.pod)
    return jobSpec
  }

  const spec: Record<string, any> = {
    ...existingSpec,
    template,
  }
  if (key === 'deployments' || key === 'statefulsets') spec.replicas = replicas
  // On create the workload has no selector, so the wizard writes one; on edit
  // the stored selector is what the running Pods and any Service already point
  // at, and it is left alone.
  if (!existingSpec.selector) {
    const selector = selectorFor(key, name)
    if (selector) spec.selector = selector
  }

  if (key === 'deployments' && input.pod) {
    spec.strategy =
      input.pod.strategyType === 'Recreate'
        ? { type: 'Recreate' }
        : {
            ...record(existingSpec.strategy),
            type: 'RollingUpdate',
            rollingUpdate: {
              ...record(record(existingSpec.strategy).rollingUpdate),
              maxUnavailable: rollingValue(input.pod.maxUnavailable),
              maxSurge: rollingValue(input.pod.maxSurge),
            },
          }
  }
  if ((key === 'statefulsets' || key === 'daemonsets') && input.pod) {
    spec.updateStrategy =
      input.pod.updateType === 'OnDelete'
        ? { type: 'OnDelete' }
        : {
            type: 'RollingUpdate',
            rollingUpdate: {
              ...record(record(existingSpec.updateStrategy).rollingUpdate),
              ...(key === 'statefulsets' ? { partition: input.pod.partition } : {}),
            },
          }
  }
  if (key === 'statefulsets' && input.pod && !input.existing) {
    if (!input.pod.volumeClaimTemplates.length) {
      delete spec.volumeClaimTemplates
      return spec
    }
    spec.volumeClaimTemplates = input.pod.volumeClaimTemplates
      .filter((item) => item.name)
      .map((item) => ({
        metadata: { name: item.name },
        spec: {
          ...(item.storageClassName ? { storageClassName: item.storageClassName } : {}),
          accessModes: [item.accessMode],
          resources: { requests: { storage: item.storage } },
        },
      }))
  }
  return spec
}

function rollingValue(value: string) {
  return /^\d+$/.test(value) ? Number(value) : value
}

function applyJobNumbers(spec: Record<string, any>, pod: WorkloadPodForm): void {
  const entries: Array<[string, number | undefined]> = [
    ['completions', pod.jobCompletions],
    ['parallelism', pod.jobParallelism],
    ['backoffLimit', pod.jobBackoffLimit],
    ['activeDeadlineSeconds', pod.jobActiveDeadlineSeconds],
  ]
  for (const [field, value] of entries) {
    if (value === undefined || value === null) delete spec[field]
    else spec[field] = value
  }
}
