import type { ResourceConfig } from '@/config/resources'
import { buildBaseResource, newResourceFormBase, resourceFormBase } from '@/domain/resource-editor/shared'
import type { ResourceFormBase } from '@/domain/resource-editor/types'
import { secretFormAdapter, type SecretForm } from '@/domain/resource-editor/adapters/secret'
import { serviceFormAdapter, type ServiceForm } from '@/domain/resource-editor/adapters/service'
import { mergeIngressSpec, type IngressRuleForm, type IngressTlsForm } from '@/domain/ingress'
import { containerToForm, newContainer, podFormFromSpec, type ContainerForm, type WorkloadPodForm } from '@/domain/workload'
import { buildWorkloadSpec, isWorkloadKey } from '@/domain/workload-spec'
import { validBackendPort } from './service'
import { logConfigFormFromResource, logConfigSpec, logConfigProblem } from '@/domain/logconfig-form'
import type { LogConfigForm } from '@/domain/logconfig-form'
import type { KubeResource } from '@/types/api'
import { applyFormChanges } from './resource-draft'
import { validateObjectEdit } from './resource-actions'
import { workloadIssue, type GuideIssue } from './workload-checks'
import { cronPreview } from './cron-preview'
import { fromYAML } from '@/utils/yaml'
function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export const GUIDED_KEYS = new Set([
  'deployments',
  'statefulsets',
  'daemonsets',
  'cronjobs',
  'jobs',
  'services',
  'ingresses',
  'configmaps',
  'secrets',
  'persistentvolumeclaims',
  'logconfigs',
])

export interface GuideState {
  podLabels: ResourceFormBase['labels']
  labelsTouched?: boolean
  podLabelsTouched?: boolean
  selector?: Record<string, unknown>
  base: ResourceFormBase
  replicas: number
  schedule: string
  containers: ContainerForm[]
  pod: WorkloadPodForm
  service?: ServiceForm
  secret?: SecretForm
  data: Array<{ key: string; value: string }>
  ingress: {
    className: string
    rules: IngressRuleForm[]
    tls: IngressTlsForm[]
  }
  logConfig: LogConfigForm
  pvc: {
    storage: string
    storageClass: string
    accessMode: 'ReadWriteOnce' | 'ReadOnlyMany' | 'ReadWriteMany'
  }
}

function defaultContainer(): ContainerForm {
  const container = newContainer(1)
  container.image = 'nginx:1.27'
  return container
}

export function guideState(config: ResourceConfig, existing: KubeResource | undefined, namespace: string): GuideState {
  const base = existing ? resourceFormBase(existing) : { ...newResourceFormBase(), namespace }
  if (!base.name) {
    base.name = config.key === 'ingresses' ? 'example-ingress' : 'example-app'
    base.labels[0]!.value = base.name
  }
  const spec = record(existing?.spec)
  const template = record(config.key === 'cronjobs' ? spec.jobTemplate?.spec?.template : spec.template)
  const podSpec = record(template.spec)
  if (existing && !existing.metadata.labels) base.labels = []
  const normalContainers = Array.isArray(podSpec.containers) ? podSpec.containers : []
  const initContainers = Array.isArray(podSpec.initContainers) ? podSpec.initContainers : []
  const containers =
    normalContainers.length || initContainers.length
      ? [
          ...normalContainers.map((container: unknown) => containerToForm(record(container), 'normal')),
          ...initContainers.map((container: unknown) => containerToForm(record(container), 'init')),
        ]
      : [defaultContainer()]
  const serviceForm = existing ? serviceFormAdapter.fillForm(existing) : { ...serviceFormAdapter.createEmptyForm(), namespace }
  const secretForm = existing ? secretFormAdapter.fillForm(existing) : { ...secretFormAdapter.createEmptyForm(), namespace }
  const ingressRules: IngressRuleForm[] = Array.isArray(spec.rules)
    ? spec.rules.map((ruleValue: unknown) => {
        const rule = record(ruleValue)
        return {
          host: String(rule.host || ''),
          paths: (Array.isArray(record(rule.http).paths) ? record(rule.http).paths : []).map((pathValue: unknown) => {
            const path = record(pathValue)
            return {
              path: String(path.path || '/'),
              pathType: path.pathType || 'Prefix',
              serviceName: String(record(record(path.backend).service).name || ''),
              servicePort: path.backend?.service?.port?.name ?? path.backend?.service?.port?.number ?? 80,
            }
          }),
        }
      })
    : [{ host: '', paths: [{ path: '/', pathType: 'Prefix', serviceName: '', servicePort: 80 }] }]
  return {
    podLabels: existing
      ? Object.entries(record(template.metadata?.labels)).map(([key, value]) => ({ key, value: String(value) }))
      : [{ key: 'app', value: base.name }],
    selector: spec.selector,
    base,
    replicas: Number(spec.replicas ?? 1),
    schedule: String(spec.schedule || '0 2 * * *'),
    containers,
    // The Pod-level form starts from what the object already holds: it is
    // shown only once the wizard grows the controls, and until then the
    // builder simply carries the stored values through untouched.
    logConfig: logConfigFormFromResource(existing),
    pod: podFormFromSpec(podSpec, spec, config.key),
    service: serviceForm,
    secret: secretForm,
    data: existing?.data
      ? Object.entries(existing.data).map(([key, value]) => ({ key, value }))
      : [{ key: 'app.properties', value: 'key=value' }],
    ingress: {
      className: String(spec.ingressClassName ?? (existing ? '' : 'nginx')),
      rules: ingressRules,
      tls: Array.isArray(spec.tls)
        ? spec.tls.map((tlsValue: unknown) => {
            const tls = record(tlsValue)
            return { hosts: Array.isArray(tls.hosts) ? tls.hosts.join(', ') : '', secretName: String(tls.secretName || '') }
          })
        : [],
    },
    pvc: {
      storage: String(record(record(spec.resources).requests).storage || '10Gi'),
      storageClass: String(spec.storageClassName || ''),
      accessMode: Array.isArray(spec.accessModes) ? spec.accessModes[0] || 'ReadWriteOnce' : 'ReadWriteOnce',
    },
  }
}

function syncBase<T extends ResourceFormBase>(form: T, base: ResourceFormBase): T {
  return { ...form, name: base.name, namespace: base.namespace, labels: base.labels }
}

function buildGuidedResource(
  config: ResourceConfig,
  state: GuideState,
  existing?: KubeResource,
  editing = Boolean(existing),
): KubeResource {
  if (config.key === 'services' && state.service) {
    return serviceFormAdapter.buildResource(syncBase(state.service, state.base), existing)
  }
  if (config.key === 'secrets' && state.secret) {
    return secretFormAdapter.buildResource(syncBase(state.secret, state.base), existing)
  }
  const base = buildBaseResource(config, state.base, existing)
  if (isWorkloadKey(config.key)) {
    // The workload kinds share one builder with the domain layer, where the
    // rules the editor has to keep are testable: a stored selector is never
    // rewritten, the Pod template's annotations and Pod-level fields survive,
    // and a Job gets the restart policy its Pod template requires.
    base.spec = buildWorkloadSpec({
      key: config.key,
      name: state.base.name,
      replicas: state.replicas,
      schedule: state.schedule,
      containers: state.containers,
      pod: state.pod,
      existingSpec: record(existing?.spec),
      existing: editing ? existing : undefined,
    })
    const spec = record(base.spec)
    const template = config.key === 'cronjobs' ? spec.jobTemplate.spec.template : spec.template
    template.metadata.labels = Object.fromEntries(state.podLabels.filter((row) => row.key).map((row) => [row.key, row.value]))
    if (!editing && spec.selector?.matchLabels?.app === existing?.metadata.name && spec.selector?.matchLabels?.app)
      spec.selector = { ...spec.selector, matchLabels: { ...spec.selector.matchLabels, app: state.base.name } }
  } else if (config.key === 'configmaps') {
    base.data = Object.fromEntries(state.data.filter((item) => item.key).map((item) => [item.key, item.value]))
  } else if (config.key === 'ingresses') {
    base.spec = mergeIngressSpec(record(base.spec), {
      className: state.ingress.className,
      rules: state.ingress.rules,
      tls: state.ingress.tls,
      editing: Boolean(existing),
    })
  } else if (config.key === 'logconfigs') {
    base.spec = logConfigSpec(state.logConfig)
  } else if (config.key === 'persistentvolumeclaims') {
    base.spec = {
      ...record(base.spec),
      accessModes: [state.pvc.accessMode],
      ...(state.pvc.storageClass ? { storageClassName: state.pvc.storageClass } : {}),
      resources: { requests: { storage: state.pvc.storage } },
    }
  }
  return base
}
export function readEditorSource(config: ResourceConfig, content: string, namespace: string, existing?: KubeResource) {
  const value = fromYAML<KubeResource>(content)
  if (!value?.metadata?.name || typeof value.metadata.name !== 'string') throw new Error('资源必须包含 metadata.name')
  if (existing) return validateObjectEdit(existing, value)
  const version = config.group ? config.group + '/' + config.version : config.version
  if (value.kind !== config.kind || value.apiVersion !== version)
    throw new Error('需要 ' + version + ' 的 ' + config.kind + ' 对象，其他类型请通过 YAML 创建入口提交')
  if (config.namespaced) {
    if (!namespace || (value.metadata.namespace && value.metadata.namespace !== namespace))
      throw new Error('命名空间与当前空间不一致，请核对目标')
    value.metadata.namespace = namespace
  }
  return value
}
export function renameResource(state: GuideState, name: string) {
  const follow = (rows: GuideState['podLabels'], touched?: boolean) =>
    rows.map((row) => (!touched && row.key === 'app' && row.value === state.base.name ? { ...row, value: name } : row))
  return {
    base: { ...state.base, name, labels: follow(state.base.labels, state.labelsTouched) },
    podLabels: follow(state.podLabels, state.podLabelsTouched),
  }
}

export function formObject(config: ResourceConfig, state: GuideState, source?: KubeResource, editing = Boolean(source)) {
  const next = buildGuidedResource(config, state, source, editing)
  if (!source) return next
  const initial = buildGuidedResource(config, guideState(config, source, state.base.namespace), source, editing)
  const merged = applyFormChanges(source, initial, next)
  if (config.key === 'services' && state.service?.serviceType === 'ExternalName') merged.spec = next.spec
  return merged
}

export function rowProblem(rows: Array<{ key: string }>, index: number) {
  const key = rows[index]?.key
  if (!key || !/^[A-Za-z0-9._-]+$/.test(key) || key === '.' || key.startsWith('..')) return '请填写有效的键名'
  if (rows.some((row, i) => i !== index && row.key === key)) return '键名重复，不能覆盖另一行'
}
export function guideIssue(config: ResourceConfig, state: GuideState, source?: KubeResource): GuideIssue | undefined {
  const name = state.base.name
  if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(name) || name.length > 253 || name.includes('..'))
    return { message: '资源名称需为合法的小写 DNS 名称', target: 'resource-name' }
  for (const [type, rows] of [
    ['resource', state.base.labels],
    ['pod', state.podLabels],
  ] as const) {
    if (rows.some((v, i) => !v.key.trim() || rows.findIndex((item) => item.key === v.key) !== i))
      return { message: '标签键不能为空或重复', target: type + '-labels' }
  }
  if (config.key === 'logconfigs') {
    const message = logConfigProblem(state.logConfig)
    if (message)
      return {
        message,
        target: message.includes('路径')
          ? 'log-file'
          : message.includes('正则')
            ? 'log-pattern'
            : message.includes('时长')
              ? 'log-duration'
              : 'log-fields',
      }
  }
  if (config.key === 'services' && state.service) {
    const svc = state.service
    if (svc.serviceType === 'ExternalName') {
      if (!svc.serviceExternalName.trim()) return { message: '请填写 ExternalName 对应的 DNS 名称', target: 'external-name' }
    } else {
      if (!svc.servicePorts.length) return { message: '请至少配置一条服务端口映射', target: 'add-port' }
      for (const [i, p] of svc.servicePorts.entries()) {
        if (
          !validBackendPort(p.port) ||
          !validBackendPort(p.targetPort) ||
          (svc.servicePorts.length > 1 && !p.name) ||
          svc.servicePorts.some(
            (row, j) => j !== i && ((row.name && row.name === p.name) || (row.port === p.port && p.protocol === row.protocol)),
          )
        )
          return {
            message: '映射第 ' + (i + 1) + ' 行需填写独立端口名称、1–65535 服务端口和有效的数字或命名目标端口',
            target: 'service-port-' + i,
          }
      }
    }
  }
  if (config.key === 'ingresses') {
    for (const [i, rule] of state.ingress.rules.entries()) {
      for (const [j, path] of rule.paths.entries())
        if (
          !path.serviceName ||
          !validBackendPort(path.servicePort) ||
          (!path.path.startsWith('/') && path.pathType !== 'ImplementationSpecific')
        )
          return {
            message: '规则 ' + (i + 1) + ' 第 ' + (j + 1) + ' 条路径需补全服务和命名或数字端口，路径以 / 开头',
            target: 'route-' + i + '-' + j,
          }
    }
    const missing = state.ingress.tls.findIndex((tls) => tls.hosts.trim() && !tls.secretName.trim())
    if (missing >= 0) return { message: 'TLS 第 ' + (missing + 1) + ' 行缺少证书', target: 'tls-' + missing }
  }
  if (config.key === 'persistentvolumeclaims' && !/^\d+(?:\.\d+)?(?:[EPTGMK]i?|[mk])?$/.test(state.pvc.storage))
    return { message: '请填写存储容量，如 20Gi', target: 'pvc-storage' }
  if (config.key === 'configmaps' || (config.key === 'secrets' && state.secret?.secretType === 'Opaque')) {
    const rows = config.key === 'secrets' ? state.secret!.data : state.data
    for (const [i, row] of rows.entries()) {
      const error = rowProblem(rows, i)
      if (error) return { message: '第 ' + (i + 1) + ' 行' + error, target: 'data-' + i }
      if ('intent' in row && row.intent === 'replace' && !row.value)
        return { message: '替换值不能为空，如需空值请选择置空', target: 'replacement-' + i }
    }
  }
  if (config.key === 'secrets' && state.secret) {
    const s = state.secret
    if (s.secretType === 'kubernetes.io/tls' && (!source || s.tlsMode === 'replace') && (!s.tlsCrt.trim() || !s.tlsKey.trim()))
      return { message: '请输入完整证书与私钥', target: 'tls-crt' }
    if (s.secretType === 'kubernetes.io/dockerconfigjson' && !s.registryUnsupported) {
      const server = s.registryServer.trim()
      if (
        !server ||
        (server !== s.registryOriginal && Object.hasOwn(s.registryConfig?.auths || {}, server)) ||
        !s.registryUsername ||
        !s.registryPassword
      )
        return { message: '请填写唯一仓库地址、用户名和密码', target: 'registry-server' }
    }
  }
  if (isWorkloadKey(config.key)) {
    if (
      config.key === 'cronjobs' &&
      !cronPreview(state.schedule, record(source?.spec).timeZone) &&
      record(source?.spec).schedule !== state.schedule
    )
      return { message: '请输入有效的五段 Cron 表达式，如 0 2 * * *', target: 'schedule' }
    const selector = record(state.selector).matchLabels
    if (selector && Object.entries(selector).some(([key, value]) => !state.podLabels.some((row) => row.key === key && row.value === value)))
      return { message: 'Pod 标签必须匹配工作负载的选择器', target: 'pod-labels' }
    return workloadIssue(config.key, state.containers, state.pod)
  }
}
