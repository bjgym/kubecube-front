import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Divider, Input, InputNumber, Segmented, Select, Space, Tag, Typography, message } from 'antd'
import { FileCode2, Minus, Plus, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { resourceApi } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { defaultResourceYaml, getResourceConfig, type ResourceConfig } from '@/config/resources'
import { buildBaseResource, newResourceFormBase, resourceFormBase } from '@/domain/resource-editor/shared'
import type { ResourceFormBase } from '@/domain/resource-editor/types'
import { secretFormAdapter, type SecretForm } from '@/domain/resource-editor/adapters/secret'
import { serviceFormAdapter, type ServiceForm } from '@/domain/resource-editor/adapters/service'
import { mergeIngressSpec, type IngressRuleForm, type IngressTlsForm } from '@/domain/ingress'
import { containerToForm, newContainer, podFormFromSpec, type ContainerForm, type WorkloadPodForm } from '@/domain/workload'
import { formFingerprint, isDirty } from '@/domain/leave-guard'
import { buildWorkloadSpec, isWorkloadKey } from '@/domain/workload-spec'
import { logConfigFormFromResource, logConfigSpec } from '@/domain/logconfig-form'
import type { LogConfigForm } from '@/domain/logconfig-form'
import { LogConfigGuide } from './LogConfigGuide'
import { PageHeader } from '@/shell/components/PageHeader'
import { MonacoYamlEditor } from '@/shell/components/MonacoYamlEditor'
import { confirmLeave } from '@/shell/confirm'
import { ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Field, FieldGrid, KeyValueEditor, Panel, PanelBody, PanelToolbar, RowGrid, Section } from '@/shell/components/primitives.tsx'
import { AdvancedContainerPanel } from './AdvancedContainerPanel'
import { PodSettingsPanel } from './PodSettingsPanel'
import { useScopeState } from '@/shell/scope-service'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource } from '@/types/api'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { record, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'

const GUIDED_KEYS = new Set([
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

interface GuideState {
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

function guideState(config: ResourceConfig, existing: KubeResource | undefined, namespace: string): GuideState {
  const base = existing ? resourceFormBase(existing) : { ...newResourceFormBase(), namespace }
  if (!base.name) {
    base.name = config.key === 'ingresses' ? 'example-ingress' : 'example-app'
    base.labels[0]!.value = base.name
  }
  const spec = record(existing?.spec)
  const podSpec = record(record(spec.template).spec)
  const cronPodSpec = record(record(record(record(spec.jobTemplate).spec).template).spec)
  const normalContainers = Array.isArray(podSpec.containers)
    ? podSpec.containers
    : Array.isArray(cronPodSpec.containers)
      ? cronPodSpec.containers
      : Array.isArray(spec.containers)
        ? spec.containers
        : []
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
              servicePort: Number(record(record(record(path.backend).service).port).number || 80),
            }
          }),
        }
      })
    : [{ host: '', paths: [{ path: '/', pathType: 'Prefix', serviceName: '', servicePort: 80 }] }]
  return {
    base,
    replicas: Number(spec.replicas ?? 1),
    schedule: String(spec.schedule || '0 2 * * *'),
    containers,
    // The Pod-level form starts from what the object already holds: it is
    // shown only once the wizard grows the controls, and until then the
    // builder simply carries the stored values through untouched.
    logConfig: logConfigFormFromResource(existing),
    pod: podFormFromSpec(
      record(record(record(record(spec.jobTemplate).spec).template).spec).containers
        ? record(record(spec.jobTemplate).spec).template?.spec
        : podSpec,
      spec,
      config.key,
    ),
    service: serviceForm,
    secret: secretForm,
    data: existing?.data
      ? Object.entries(existing.data).map(([key, value]) => ({ key, value }))
      : [{ key: 'app.properties', value: 'key=value' }],
    ingress: {
      className: String(spec.ingressClassName || 'nginx'),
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

function buildGuidedResource(config: ResourceConfig, state: GuideState, existing?: KubeResource): KubeResource {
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
      existing,
    })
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

function imageRows(resource: KubeResource | undefined): Array<{ name: string; image: string }> {
  const containers = record(record(record(record(resource?.spec).template).spec)).containers
  return (Array.isArray(containers) ? containers : []).map((container: unknown) => {
    const value = record(container)
    return { name: String(value.name || ''), image: String(value.image || '') }
  })
}

function GuidedResourceEditor({
  config,
  existing,
  namespace,
  onChange,
}: {
  config: ResourceConfig
  existing?: KubeResource
  namespace: string
  onChange: (resource: KubeResource) => void
}) {
  const [state, setState] = useState<GuideState>(() => guideState(config, existing, namespace))
  const resource = useMemo(() => buildGuidedResource(config, state, existing), [config, existing, state])
  useEffect(() => {
    onChange(resource)
  }, [onChange, resource])

  const patch = (next: Partial<GuideState>) => setState((current) => ({ ...current, ...next }))

  return (
    <FieldGrid>
      <Field label="资源名称">
        <Input
          value={state.base.name}
          disabled={Boolean(existing)}
          placeholder="例如 order-service"
          onChange={(event) => patch({ base: { ...state.base, name: event.target.value } })}
        />
      </Field>
      <Field label="命名空间">
        <Input value={existing?.metadata.namespace || namespace} disabled />
      </Field>
      {['deployments', 'statefulsets'].includes(config.key) ? (
        <Field label="期望副本数">
          <InputNumber min={0} max={1000} value={state.replicas} onChange={(value) => patch({ replicas: Number(value ?? 0) })} />
        </Field>
      ) : null}
      {config.key === 'cronjobs' ? (
        <Field label="Cron 调度规则">
          <Input value={state.schedule} onChange={(event) => patch({ schedule: event.target.value })} />
        </Field>
      ) : null}
      <Field label="标签" full>
        <KeyValueEditor
          entries={state.base.labels}
          onChange={(labels) => patch({ base: { ...state.base, labels } })}
          keyPlaceholder="标签键"
          valuePlaceholder="标签值"
        />
      </Field>

      {['deployments', 'statefulsets', 'daemonsets', 'cronjobs', 'jobs'].includes(config.key) ? (
        <>
          <Divider className="col-span-full" size="small" />
          <div className="col-span-full">
            <Space className="mb-3">
              <Typography.Text strong>容器</Typography.Text>
              <Button
                size="small"
                icon={<Plus size={13} />}
                onClick={() => patch({ containers: [...state.containers, newContainer(state.containers.length + 1)] })}
              >
                业务容器
              </Button>
              <Button
                size="small"
                icon={<Plus size={13} />}
                onClick={() => patch({ containers: [...state.containers, newContainer(state.containers.length + 1, 'init')] })}
              >
                Init 容器
              </Button>
            </Space>
            {state.containers.map((container, index) => (
              <RowGrid className="mb-2" key={index}>
                <Input
                  value={container.name}
                  placeholder="容器名称"
                  onChange={(event) =>
                    patch({
                      containers: state.containers.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, name: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Input
                  value={container.image}
                  placeholder="registry/image:tag"
                  onChange={(event) =>
                    patch({
                      containers: state.containers.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, image: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Select
                  value={container.kind}
                  options={[
                    { label: '业务', value: 'normal' },
                    { label: 'Init', value: 'init' },
                  ]}
                  onChange={(kind) =>
                    patch({ containers: state.containers.map((item, itemIndex) => (itemIndex === index ? { ...item, kind } : item)) })
                  }
                />
                <Input
                  value={container.cpuRequest}
                  placeholder="CPU 请求"
                  onChange={(event) =>
                    patch({
                      containers: state.containers.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, cpuRequest: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Input
                  value={container.memoryRequest}
                  placeholder="内存请求"
                  onChange={(event) =>
                    patch({
                      containers: state.containers.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, memoryRequest: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Button
                  danger
                  type="text"
                  icon={<Minus size={14} />}
                  disabled={state.containers.length === 1}
                  onClick={() => patch({ containers: state.containers.filter((_item, itemIndex) => itemIndex !== index) })}
                />
              </RowGrid>
            ))}
            <Collapse
              className="w-full"
              items={state.containers.map((container, index) => ({
                key: String(index),
                label: `容器高级设置：端口、环境变量、挂载、启动命令与探针（${container.name || `第 ${index + 1} 个`}）`,
                children: (
                  <AdvancedContainerPanel
                    container={container}
                    onChange={(next) =>
                      patch({ containers: state.containers.map((item, itemIndex) => (itemIndex === index ? next : item)) })
                    }
                  />
                ),
              }))}
            />

            <Collapse
              className="w-full"
              items={[
                {
                  key: 'pod',
                  label: 'Pod 设置：存储卷、拉取凭据、调度、亲和性与更新策略',
                  children: <PodSettingsPanel pod={state.pod} configKey={config.key} onChange={(pod) => patch({ pod })} />,
                },
              ]}
            />
          </div>
        </>
      ) : null}

      {config.key === 'services' && state.service ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label="服务类型">
            <Select
              value={state.service.serviceType}
              options={['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].map((value) => ({ value }))}
              onChange={(serviceType) => patch({ service: { ...state.service!, serviceType } })}
            />
          </Field>
          <Field label="ExternalName">
            <Input
              value={state.service.serviceExternalName}
              disabled={state.service.serviceType !== 'ExternalName'}
              onChange={(event) => patch({ service: { ...state.service!, serviceExternalName: event.target.value } })}
            />
          </Field>
          <Field label="Pod 选择器" full>
            <KeyValueEditor
              entries={state.service.serviceSelector}
              onChange={(serviceSelector) => patch({ service: { ...state.service!, serviceSelector } })}
              keyPlaceholder="标签键"
              valuePlaceholder="标签值"
            />
          </Field>
          <Field label="服务端口" full>
            {state.service.servicePorts.map((portValue, index) => (
              <RowGrid className="mb-2" key={index}>
                <Input
                  value={portValue.name}
                  placeholder="http"
                  onChange={(event) =>
                    patch({
                      service: {
                        ...state.service!,
                        servicePorts: state.service!.servicePorts.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, name: event.target.value } : item,
                        ),
                      },
                    })
                  }
                />
                <InputNumber
                  min={1}
                  max={65535}
                  value={portValue.port}
                  onChange={(value) =>
                    patch({
                      service: {
                        ...state.service!,
                        servicePorts: state.service!.servicePorts.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, port: Number(value || 1) } : item,
                        ),
                      },
                    })
                  }
                />
                <InputNumber
                  min={1}
                  max={65535}
                  value={portValue.targetPort}
                  onChange={(value) =>
                    patch({
                      service: {
                        ...state.service!,
                        servicePorts: state.service!.servicePorts.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, targetPort: Number(value || 1) } : item,
                        ),
                      },
                    })
                  }
                />
                <Select
                  value={portValue.protocol}
                  options={['TCP', 'UDP', 'SCTP'].map((value) => ({ value }))}
                  onChange={(protocol) =>
                    patch({
                      service: {
                        ...state.service!,
                        servicePorts: state.service!.servicePorts.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, protocol } : item,
                        ),
                      },
                    })
                  }
                />
                <Button
                  danger
                  type="text"
                  icon={<Minus size={14} />}
                  onClick={() =>
                    patch({
                      service: {
                        ...state.service!,
                        servicePorts: state.service!.servicePorts.filter((_item, itemIndex) => itemIndex !== index),
                      },
                    })
                  }
                />
              </RowGrid>
            ))}
            <Button
              icon={<Plus size={14} />}
              onClick={() =>
                patch({
                  service: {
                    ...state.service!,
                    servicePorts: [...state.service!.servicePorts, { name: '', port: 80, targetPort: 8080, protocol: 'TCP' }],
                  },
                })
              }
            >
              添加端口
            </Button>
          </Field>
        </>
      ) : null}

      {config.key === 'secrets' && state.secret ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label="Secret 类型">
            <Select
              value={state.secret.secretType}
              options={[
                { label: 'Opaque', value: 'Opaque' },
                { label: 'TLS 证书', value: 'kubernetes.io/tls' },
                { label: '镜像仓库凭据', value: 'kubernetes.io/dockerconfigjson' },
              ]}
              onChange={(secretType) => patch({ secret: { ...state.secret!, secretType } })}
            />
          </Field>
          {state.secret.secretType === 'kubernetes.io/tls' ? (
            <>
              <Field label="证书 tls.crt" full>
                <Input.TextArea
                  rows={4}
                  value={state.secret.tlsCrt}
                  onChange={(event) => patch({ secret: { ...state.secret!, tlsCrt: event.target.value } })}
                />
              </Field>
              <Field label="私钥 tls.key" full>
                <Input.TextArea
                  rows={4}
                  value={state.secret.tlsKey}
                  onChange={(event) => patch({ secret: { ...state.secret!, tlsKey: event.target.value } })}
                />
              </Field>
            </>
          ) : state.secret.secretType === 'kubernetes.io/dockerconfigjson' ? (
            <>
              <Field label="仓库地址">
                <Input
                  value={state.secret.registryServer}
                  onChange={(event) => patch({ secret: { ...state.secret!, registryServer: event.target.value } })}
                />
              </Field>
              <Field label="用户名">
                <Input
                  value={state.secret.registryUsername}
                  onChange={(event) => patch({ secret: { ...state.secret!, registryUsername: event.target.value } })}
                />
              </Field>
              <Field label="密码">
                <Input.Password
                  value={state.secret.registryPassword}
                  onChange={(event) => patch({ secret: { ...state.secret!, registryPassword: event.target.value } })}
                />
              </Field>
              <Field label="邮箱">
                <Input
                  value={state.secret.registryEmail}
                  onChange={(event) => patch({ secret: { ...state.secret!, registryEmail: event.target.value } })}
                />
              </Field>
            </>
          ) : (
            <Field label="敏感数据" full>
              <KeyValueEditor entries={state.secret.data} onChange={(data) => patch({ secret: { ...state.secret!, data } })} />
            </Field>
          )}
        </>
      ) : null}

      {config.key === 'configmaps' ? (
        <Field label="配置数据" full>
          <KeyValueEditor
            entries={state.data}
            onChange={(data) => patch({ data })}
            keyPlaceholder="键 / 文件名"
            valuePlaceholder="值或文件内容"
          />
        </Field>
      ) : null}

      {config.key === 'ingresses' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label="Ingress Class">
            <Input
              value={state.ingress.className}
              onChange={(event) => patch({ ingress: { ...state.ingress, className: event.target.value } })}
            />
          </Field>
          <div className="col-span-full">
            <Space className="mb-3">
              <Typography.Text strong>规则</Typography.Text>
              <Button
                icon={<Plus size={13} />}
                onClick={() =>
                  patch({
                    ingress: {
                      ...state.ingress,
                      rules: [
                        ...state.ingress.rules,
                        { host: '', paths: [{ path: '/', pathType: 'Prefix', serviceName: '', servicePort: 80 }] },
                      ],
                    },
                  })
                }
              >
                添加域名
              </Button>
            </Space>
            {state.ingress.rules.map((rule, ruleIndex) => (
              <div className="mb-2 p-3" key={ruleIndex}>
                <RowGrid className="mb-2">
                  <Input
                    value={rule.host}
                    placeholder="域名"
                    onChange={(event) =>
                      patch({
                        ingress: {
                          ...state.ingress,
                          rules: state.ingress.rules.map((item, itemIndex) =>
                            itemIndex === ruleIndex ? { ...item, host: event.target.value } : item,
                          ),
                        },
                      })
                    }
                  />
                  <Button
                    danger
                    icon={<Minus size={14} />}
                    onClick={() =>
                      patch({
                        ingress: { ...state.ingress, rules: state.ingress.rules.filter((_item, itemIndex) => itemIndex !== ruleIndex) },
                      })
                    }
                  >
                    删除域名
                  </Button>
                </RowGrid>
                {rule.paths.map((pathValue, pathIndex) => (
                  <RowGrid className="mb-2" key={pathIndex}>
                    <Input
                      value={pathValue.path}
                      onChange={(event) =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, itemIndex) =>
                              itemIndex === ruleIndex
                                ? {
                                    ...item,
                                    paths: item.paths.map((pathItem, pathItemIndex) =>
                                      pathItemIndex === pathIndex ? { ...pathItem, path: event.target.value } : pathItem,
                                    ),
                                  }
                                : item,
                            ),
                          },
                        })
                      }
                    />
                    <Select
                      value={pathValue.pathType}
                      options={['Prefix', 'Exact', 'ImplementationSpecific'].map((value) => ({ value }))}
                      onChange={(pathType) =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, itemIndex) =>
                              itemIndex === ruleIndex
                                ? {
                                    ...item,
                                    paths: item.paths.map((pathItem, pathItemIndex) =>
                                      pathItemIndex === pathIndex ? { ...pathItem, pathType } : pathItem,
                                    ),
                                  }
                                : item,
                            ),
                          },
                        })
                      }
                    />
                    <Input
                      value={pathValue.serviceName}
                      placeholder="Service"
                      onChange={(event) =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, itemIndex) =>
                              itemIndex === ruleIndex
                                ? {
                                    ...item,
                                    paths: item.paths.map((pathItem, pathItemIndex) =>
                                      pathItemIndex === pathIndex ? { ...pathItem, serviceName: event.target.value } : pathItem,
                                    ),
                                  }
                                : item,
                            ),
                          },
                        })
                      }
                    />
                    <InputNumber
                      min={1}
                      max={65535}
                      value={pathValue.servicePort}
                      onChange={(value) =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, itemIndex) =>
                              itemIndex === ruleIndex
                                ? {
                                    ...item,
                                    paths: item.paths.map((pathItem, pathItemIndex) =>
                                      pathItemIndex === pathIndex ? { ...pathItem, servicePort: Number(value || 80) } : pathItem,
                                    ),
                                  }
                                : item,
                            ),
                          },
                        })
                      }
                    />
                    <Button
                      danger
                      type="text"
                      icon={<Minus size={14} />}
                      onClick={() =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, itemIndex) =>
                              itemIndex === ruleIndex
                                ? { ...item, paths: item.paths.filter((_pathItem, pathItemIndex) => pathItemIndex !== pathIndex) }
                                : item,
                            ),
                          },
                        })
                      }
                    />
                  </RowGrid>
                ))}
                <Button
                  size="small"
                  icon={<Plus size={13} />}
                  onClick={() =>
                    patch({
                      ingress: {
                        ...state.ingress,
                        rules: state.ingress.rules.map((item, itemIndex) =>
                          itemIndex === ruleIndex
                            ? { ...item, paths: [...item.paths, { path: '/', pathType: 'Prefix', serviceName: '', servicePort: 80 }] }
                            : item,
                        ),
                      },
                    })
                  }
                >
                  添加路径
                </Button>
              </div>
            ))}
          </div>
          <Field label="TLS 证书" full>
            {state.ingress.tls.map((tls, index) => (
              <RowGrid className="mb-2" key={index}>
                <Input
                  value={tls.hosts}
                  placeholder="域名列表，逗号分隔"
                  onChange={(event) =>
                    patch({
                      ingress: {
                        ...state.ingress,
                        tls: state.ingress.tls.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, hosts: event.target.value } : item,
                        ),
                      },
                    })
                  }
                />
                <Input
                  value={tls.secretName}
                  placeholder="TLS Secret"
                  onChange={(event) =>
                    patch({
                      ingress: {
                        ...state.ingress,
                        tls: state.ingress.tls.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, secretName: event.target.value } : item,
                        ),
                      },
                    })
                  }
                />
                <Button
                  danger
                  type="text"
                  icon={<Minus size={14} />}
                  onClick={() =>
                    patch({ ingress: { ...state.ingress, tls: state.ingress.tls.filter((_item, itemIndex) => itemIndex !== index) } })
                  }
                />
              </RowGrid>
            ))}
            <Button
              icon={<Plus size={14} />}
              onClick={() => patch({ ingress: { ...state.ingress, tls: [...state.ingress.tls, { hosts: '', secretName: '' }] } })}
            >
              添加 TLS
            </Button>
          </Field>
        </>
      ) : null}

      {config.key === 'persistentvolumeclaims' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label="存储容量">
            <Input value={state.pvc.storage} onChange={(event) => patch({ pvc: { ...state.pvc, storage: event.target.value } })} />
          </Field>
          <Field label="存储类别">
            <Input
              value={state.pvc.storageClass}
              onChange={(event) => patch({ pvc: { ...state.pvc, storageClass: event.target.value } })}
            />
          </Field>
          <Field label="访问模式">
            <Select
              value={state.pvc.accessMode}
              options={['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany'].map((value) => ({ value }))}
              onChange={(accessMode) => patch({ pvc: { ...state.pvc, accessMode } })}
            />
          </Field>
        </>
      ) : null}

      {config.key === 'logconfigs' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <LogConfigGuide state={state.logConfig} onChange={(logConfig) => patch({ logConfig })} />
        </>
      ) : null}
    </FieldGrid>
  )
}

function ResourceEditorBody({
  ctx,
  config,
  name,
  existing,
  updateImage = false,
}: {
  ctx: Context
  config: ResourceConfig
  name?: string
  existing?: KubeResource
  updateImage?: boolean
}) {
  const scope = useScopeState()
  // The write targets the version the scope's own cluster serves — same
  // doorway the list page reads through.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const guided = GUIDED_KEYS.has(config.key)
  const [mode, setMode] = useState<'guided' | 'yaml'>(guided ? 'guided' : 'yaml')
  // The object the form opened from. Guided editors build their form from the
  // same helper, so this is the untouched baseline for both views.
  const initialResource = useMemo(
    () =>
      guided
        ? buildGuidedResource(config, guideState(config, existing, scope.namespace), existing)
        : existing || defaultResourceYaml(config, scope.namespace),
    // The fingerprint is captured once: it describes the form as it opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const initialImages = useMemo(
    () => imageRows(existing),
    // Captured with the opened resource; the image rows that were there then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const initialModel = useMemo(
    () => formFingerprint({ yaml: toYAML(initialResource), images: initialImages }),
    [initialImages, initialResource],
  )
  const [yamlContent, setYamlContent] = useState(() => toYAML(initialResource))
  const [guidedResource, setGuidedResource] = useState<KubeResource | undefined>()
  const [images, setImages] = useState(() => initialImages)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  // Set before the post-save navigation: the form is dirty by design after a
  // successful save, and the leave guard must not ask about discarding changes
  // the operator just saved. Without this, a create landed on the "未保存的修改"
  // confirm dialog instead of the detail page.
  const saved = useRef(false)
  const ready = scopeReady(scope, config)
  const editing = Boolean(name)
  const context = resourceContext(scope, name)
  // Leaving with a changed form asks first. The comparison follows whichever
  // view is active — the guided builder's resource or the YAML text — plus the
  // image rows of 滚动更新. Comparing only `yamlContent` missed guided edits
  // and image changes, so those forms left without a prompt.
  useEffect(() => {
    const guard = () => {
      if (saved.current) return true
      const content = mode === 'yaml' ? yamlContent : toYAML(guidedResource ?? initialResource)
      return !isDirty(initialModel, { yaml: content, images }) || confirmLeave()
    }
    return ctx.router.registerLeaveGuard(`workload-editor:${config.key}:${name || 'new'}`, guard)
  }, [ctx, config.key, guidedResource, images, initialModel, initialResource, mode, name, yamlContent])

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (updateImage) {
        const containers = record(record(record(record(existing?.spec).template).spec)).containers
        const current = Array.isArray(containers) ? containers : []
        const result = await resourceApi.patch(
          config,
          context,
          {
            spec: {
              template: {
                spec: {
                  containers: current.map((container: unknown, index: number) => ({
                    ...record(container),
                    ...(images[index]?.image ? { image: images[index].image } : {}),
                  })),
                },
              },
            },
          },
          'merge',
        )
        return { result, targetName: name || '' }
      }
      const resource =
        mode === 'yaml'
          ? fromYAML<KubeResource>(yamlContent)
          : guidedResource || buildGuidedResource(config, guideState(config, existing, scope.namespace), existing)
      if (!resource.metadata?.name) throw new Error('资源必须包含 metadata.name')
      const target = resourceContext(scope, editing ? name || resource.metadata.name : resource.metadata.name)
      const result = editing
        ? await resourceApi.replace(effectiveConfig, target, resource)
        : await resourceApi.create(effectiveConfig, target, resource)
      return { result, targetName: resource.metadata.name }
    },
    onSuccess: async ({ targetName }) => {
      saved.current = true
      void message.success(updateImage ? '滚动更新已触发' : editing ? '资源配置已保存并应用' : '资源创建成功')
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
      await ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/${encodeURIComponent(targetName)}/info`))
    },
  })

  const submit = async () => {
    setError('')
    if (!ready) {
      setError('请先选择集群和空间')
      return
    }
    if (!updateImage && mode === 'yaml') {
      const issue = validateYAML(yamlContent)
      if (issue) {
        setError(issue)
        return
      }
    }
    setSubmitting(true)
    try {
      await submitMutation.mutateAsync()
    } catch (reason) {
      setError(userFacingError(reason))
    } finally {
      setSubmitting(false)
    }
  }

  const title = updateImage ? '滚动更新镜像' : editing ? `设置 ${name}` : config.createLabel || `创建${config.shortTitle}`

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', config.title, updateImage ? '滚动更新' : editing ? '设置' : '创建']}
        title={title}
        description={updateImage ? '更新容器镜像并触发一次滚动发布。' : config.description}
        actions={
          <>
            <Button
              onClick={() =>
                void ctx.router.navigate(
                  scopedPath(ctx, editing ? `/control/${config.key}/${encodeURIComponent(name!)}/info` : `/control/${config.key}/list`),
                )
              }
            >
              取消
            </Button>
            <Button type="primary" icon={<Save size={14} />} loading={submitting} onClick={() => void submit()}>
              {editing ? '保存并应用' : '确认创建'}
            </Button>
          </>
        }
      />
      {!ready ? <Alert className="mb-4" type="warning" showIcon message="请先选择集群和空间" /> : null}
      {error ? <Alert className="mb-4" type="error" showIcon message={error} /> : null}

      {updateImage ? (
        <Panel>
          <PanelBody>
            <Section title="容器镜像">
              {images.map((image, index) => (
                <RowGrid className="mb-2" key={image.name || index}>
                  <Input value={image.name} disabled />
                  <Input
                    value={image.image}
                    placeholder="registry/project/image:tag"
                    onChange={(event) =>
                      setImages((current) =>
                        current.map((item, itemIndex) => (itemIndex === index ? { ...item, image: event.target.value } : item)),
                      )
                    }
                  />
                </RowGrid>
              ))}
              {!images.length ? <Typography.Text type="secondary">当前工作负载未发现可更新的容器。</Typography.Text> : null}
            </Section>
          </PanelBody>
        </Panel>
      ) : (
        <>
          <Panel className="mb-4">
            <PanelToolbar
              start={
                <div className="grid gap-1">
                  <Typography.Text strong>配置方式</Typography.Text>
                  <Typography.Paragraph type="secondary" styles={{ root: { marginBottom: 0 } }}>
                    常用字段使用表单，高级字段切换 YAML 编辑。
                  </Typography.Paragraph>
                </div>
              }
              end={
                <Segmented
                  value={mode}
                  options={[
                    { label: '表单配置', value: 'guided', disabled: !GUIDED_KEYS.has(config.key) },
                    { label: 'YAML 编辑', value: 'yaml' },
                  ]}
                  onChange={(value) => {
                    const next = value as 'guided' | 'yaml'
                    if (next === 'yaml' && mode === 'guided' && guidedResource) setYamlContent(toYAML(guidedResource))
                    setMode(next)
                  }}
                />
              }
            />
          </Panel>
          {mode === 'guided' ? (
            <Panel>
              <PanelBody>
                <GuidedResourceEditor
                  key={`${config.key}-${existing?.metadata.uid || 'new'}`}
                  config={config}
                  existing={existing}
                  namespace={scope.namespace}
                  onChange={setGuidedResource}
                />
              </PanelBody>
            </Panel>
          ) : (
            <Panel>
              <PanelBody>
                <Space className="mb-3">
                  <Tag icon={<FileCode2 size={12} />}>YAML</Tag>
                  <Typography.Text type="secondary">支持 Kubernetes 完整对象结构。</Typography.Text>
                </Space>
                <MonacoYamlEditor
                  ctx={ctx}
                  value={yamlContent}
                  onChange={setYamlContent}
                  height="min(64vh, 680px)"
                  ariaLabel={`${title} YAML`}
                />
              </PanelBody>
            </Panel>
          )}
        </>
      )}
    </div>
  )
}

export function ResourceEditorPage({
  ctx,
  config,
  name,
  updateImage = false,
}: {
  ctx: Context
  config: ResourceConfig
  name?: string
  updateImage?: boolean
}) {
  const scope = useScopeState()
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const ready = scopeReady(scope, config)
  const editing = Boolean(name)
  const detailQuery = useQuery({
    queryKey: ['resource-editor', config.key, scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.get(effectiveConfig, resourceContext(scope, name)),
    enabled: ready && editing,
  })
  // The editor body is keyed by the selected space, so it remounts when the
  // scope finishes loading. Mounting it while the scope is still empty showed
  // the form with the wrong space and discarded anything typed before the
  // workspace arrived (a live create submitted the default name example-app).
  // Wait for the workspace, then mount the form once against the real scope.
  if (!scope.initialized) {
    return (
      <div className="min-h-40">
        {scope.error ? <ErrorState title="工作空间加载失败" description={scope.error} /> : <LoadingState text="正在加载工作空间…" />}
      </div>
    )
  }
  if (editing && detailQuery.isLoading) {
    return (
      <div className="min-h-40">
        <LoadingState text="正在加载资源…" />
      </div>
    )
  }
  if (detailQuery.isError) {
    return <ErrorState title="资源加载失败" description={userFacingError(detailQuery.error)} />
  }
  return (
    <ResourceEditorBody
      key={`${config.key}:${name || 'new'}:${detailQuery.data?.metadata.uid || 'empty'}:${scope.namespace}`}
      ctx={ctx}
      config={config}
      name={name}
      existing={detailQuery.data}
      updateImage={updateImage}
    />
  )
}

export function WorkloadEditorContribution({
  ctx,
  params,
  updateImage = false,
}: {
  ctx: Context
  params: PageProps['params']
  updateImage?: boolean
}) {
  const config = getResourceConfig(params.workload || '')
  if (!config) return <ErrorState title="未知资源类型" />
  return <ResourceEditorPage ctx={ctx} config={config} name={params.instance} updateImage={updateImage} />
}
