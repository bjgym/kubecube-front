import { useMessage } from '@/shell/i18n/messages'
import { ServiceSelection, IngressBackend, DataFields, TlsFields, ClaimFields } from './ResourceFields'
import { namedOrNumericPort } from '@/domain/service'
import { ingressMappings } from '@/domain/ingress'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Divider, Input, InputNumber, Segmented, Select, Space, Tag, Typography, message } from 'antd'
import { FileCode2, Minus, Plus, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { resourceApi } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { defaultResourceYaml, getResourceConfig, type ResourceConfig } from '@/config/resources'
import { newContainer } from '@/domain/workload'
import { GUIDED_KEYS, guideState, readEditorSource, guideIssue, renameResource, formObject, type GuideState } from '@/domain/guided-editor'
import { cpuSummary, type GuideIssue } from '@/domain/workload-checks'
import { changedLines } from '@/domain/resource-actions'
import { cronPreview } from '@/domain/cron-preview'
import { formFingerprint, isDirty } from '@/domain/leave-guard'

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
import { toYAML, validateYAML } from '@/utils/yaml'
import { record, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'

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
  editing,
  state,
  issue,
  patch,
}: {
  config: ResourceConfig
  existing?: KubeResource
  editing: boolean
  state: GuideState
  issue?: GuideIssue
  patch: (change: Partial<GuideState>) => void
}) {
  const msg = useMessage()

  const namespace = state.base.namespace
  const lastNormal = state.containers.filter((c) => c.kind === 'normal').length === 1
  const selector = state.selector ?? (!['cronjobs', 'jobs'].includes(config.key) ? { matchLabels: { app: state.base.name } } : undefined)

  return (
    <FieldGrid>
      <Field label={msg('资源名称')}>
        <Input
          value={state.base.name}
          id="resource-name"
          disabled={editing}
          placeholder={msg('例如 order-service')}
          onChange={(e) => patch(renameResource(state, e.target.value))}
        />
      </Field>
      <Field label={msg('命名空间')}>
        <Input value={existing?.metadata.namespace || namespace} disabled />
      </Field>
      {['deployments', 'statefulsets'].includes(config.key) ? (
        <Field label={msg('期望副本数')}>
          <InputNumber min={0} max={1000} value={state.replicas} onChange={(value) => patch({ replicas: Number(value ?? 0) })} />
        </Field>
      ) : null}
      {config.key === 'cronjobs' ? (
        <Field label={msg('Cron 调度规则')}>
          <Input id="schedule" value={state.schedule} onChange={(e) => patch({ schedule: e.target.value })} />
          <p>
            {msg('下次触发')}{' '}
            {cronPreview(state.schedule, record(existing?.spec).timeZone) || msg('无法预览，请核对五段 Cron 表达式及时区')}
          </p>
        </Field>
      ) : null}
      <Field label={msg('资源标签')} full>
        <div id="resource-labels">
          <KeyValueEditor
            entries={state.base.labels}
            onChange={(labels) => patch({ base: { ...state.base, labels }, labelsTouched: true })}
            keyPlaceholder={msg('标签键')}
            valuePlaceholder={msg('标签值')}
          />
        </div>
      </Field>

      {['deployments', 'statefulsets', 'daemonsets', 'cronjobs', 'jobs'].includes(config.key) ? (
        <>
          <Field label={msg('Pod 标签')} full>
            <div id="pod-labels">
              <KeyValueEditor
                entries={state.podLabels}
                onChange={(podLabels) => patch({ podLabels, podLabelsTouched: true })}
                keyPlaceholder={msg('Pod 标签键')}
                valuePlaceholder={msg('Pod 标签值')}
              />
            </div>
          </Field>
          <Field label={msg('Pod 选择器')} full>
            <code>{selector ? JSON.stringify(selector) : msg('由 Job 控制器生成')}</code>
          </Field>
          <Divider className="col-span-full" size="small" />
          <p className="col-span-full">
            {msg('CPU 单位为核或毫核（500m 为 0.5 核），内存示例为 512Mi。未修改即沿用原值，清空会移除对应配置。')}
            {cpuSummary(state.containers, state.replicas)}
          </p>
          <div className="col-span-full">
            <Space className="mb-3">
              <Typography.Text strong>{msg('容器')}</Typography.Text>
              <Button
                id="add-container"
                size="small"
                icon={<Plus size={13} />}
                onClick={() => patch({ containers: [...state.containers, newContainer(state.containers.length + 1)] })}
              >
                {msg('业务容器')}
              </Button>
              <Button
                size="small"
                icon={<Plus size={13} />}
                onClick={() => patch({ containers: [...state.containers, newContainer(state.containers.length + 1, 'init')] })}
              >
                {msg('Init 容器')}
              </Button>
            </Space>
            {state.containers.map((container, index) => (
              <RowGrid className="mb-2" key={index}>
                <Input
                  id={'container-' + index}
                  aria-label={msg('容器名称') + ' ' + (index + 1)}
                  value={container.name}
                  placeholder={msg('容器名称')}
                  onChange={(event) =>
                    patch({
                      containers: state.containers.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, name: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Input
                  id={'image-' + index}
                  aria-label={container.name + (' ' + msg('镜像'))}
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
                  disabled={lastNormal && container.kind === 'normal'}
                  value={container.kind}
                  options={[
                    { label: msg('业务'), value: 'normal' },
                    { label: 'Init', value: 'init' },
                  ]}
                  onChange={(kind) =>
                    patch({ containers: state.containers.map((item, itemIndex) => (itemIndex === index ? { ...item, kind } : item)) })
                  }
                />
                {(
                  [
                    ['cpuRequest', msg('CPU 请求')],
                    ['memoryRequest', msg('内存请求')],
                    ['cpuLimit', msg('CPU 限制')],
                    ['memoryLimit', msg('内存限制')],
                  ] as const
                ).map(([key, label]) => (
                  <label className="text-xs" key={key}>
                    {label}
                    <Input
                      aria-label={label}
                      value={container[key]}
                      placeholder={label}
                      onChange={(event) =>
                        patch({
                          containers: state.containers.map((item, i) => (i === index ? { ...item, [key]: event.target.value } : item)),
                        })
                      }
                    />
                  </label>
                ))}
                <Button
                  danger
                  type="text"
                  icon={<Minus size={14} />}
                  disabled={lastNormal && container.kind === 'normal'}
                  aria-label={msg('删除容器') + ' ' + (container.name || index + 1)}
                  onClick={() => patch({ containers: state.containers.filter((_item, itemIndex) => itemIndex !== index) })}
                />
              </RowGrid>
            ))}
            <Collapse
              key={'advanced' + issue?.target}
              defaultActiveKey={issue?.panel && issue.panel !== 'pod' ? [issue.panel] : []}
              className="w-full"
              items={state.containers.map((container, index) => ({
                key: String(index),
                label: msg('容器高级设置：端口、环境变量、挂载、启动命令与探针（{{0}}）', container.name || msg('第 {{0}} 个', index + 1)),
                children: (
                  <AdvancedContainerPanel
                    containerIndex={index}
                    volumes={[...state.pod.volumes, ...state.pod.volumeClaimTemplates].map((v) => v.name)}
                    container={container}
                    onChange={(next) =>
                      patch({ containers: state.containers.map((item, itemIndex) => (itemIndex === index ? next : item)) })
                    }
                  />
                ),
              }))}
            />

            <Collapse
              key={'pod' + issue?.target}
              defaultActiveKey={issue?.panel === 'pod' ? ['pod'] : []}
              className="w-full"
              items={[
                {
                  key: 'pod',
                  label: msg('Pod 设置：存储卷、拉取凭据、调度、亲和性与更新策略'),
                  children: (
                    <PodSettingsPanel
                      containers={state.containers}
                      editing={editing}
                      pod={state.pod}
                      configKey={config.key}
                      onChange={(pod) => patch({ pod })}
                    />
                  ),
                },
              ]}
            />
          </div>
        </>
      ) : null}

      {config.key === 'services' && state.service ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label={msg('服务类型')}>
            <Select
              value={state.service.serviceType}
              options={['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].map((value) => ({ value }))}
              onChange={(serviceType) => patch({ service: { ...state.service!, serviceType } })}
            />
          </Field>
          {state.service.serviceType === 'ExternalName' ? (
            <Field label="ExternalName">
              <Input
                value={state.service.serviceExternalName}
                id="external-name"
                onChange={(event) => patch({ service: { ...state.service!, serviceExternalName: event.target.value } })}
              />
            </Field>
          ) : (
            <>
              <ServiceSelection service={state.service} onChange={(service) => patch({ service })} />
              <Field label={msg('服务端口')} full>
                {state.service.servicePorts.map((portValue, index) => (
                  <RowGrid className="mb-2" key={index}>
                    <Input
                      id={'service-port-' + index}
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
                    <label>
                      {msg('服务端口')}
                      <InputNumber
                        aria-label={msg('服务端口')}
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
                    </label>
                    <label>
                      {msg('目标端口或名称')}
                      <Input
                        aria-label={msg('目标端口或名称')}
                        value={portValue.targetPort}
                        onChange={(event) =>
                          patch({
                            service: {
                              ...state.service!,
                              servicePorts: state.service!.servicePorts.map((v, j) =>
                                j === index ? { ...v, targetPort: namedOrNumericPort(event.target.value) } : v,
                              ),
                            },
                          })
                        }
                      />
                    </label>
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
                  id="add-port"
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
                  {msg('添加端口')}
                </Button>
              </Field>
            </>
          )}
        </>
      ) : null}

      {config.key === 'secrets' && state.secret ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label={msg('Secret 类型')}>
            <Select
              disabled={Boolean(existing)}
              value={state.secret.secretType}
              options={[
                { label: 'Opaque', value: 'Opaque' },
                { label: msg('TLS 证书'), value: 'kubernetes.io/tls' },
                { label: msg('镜像仓库凭据'), value: 'kubernetes.io/dockerconfigjson' },
              ]}
              onChange={(secretType) => patch({ secret: { ...state.secret!, secretType } })}
            />
          </Field>
          {state.secret.secretType === 'kubernetes.io/tls' ? (
            <TlsFields form={state.secret} existing={existing} onChange={(secret) => patch({ secret })} />
          ) : state.secret.secretType === 'kubernetes.io/dockerconfigjson' ? (
            state.secret.registryUnsupported ? (
              <Alert type="warning" message={msg('此仓库凭据需在 YAML 中编辑。保留原始配置，可直接调整标签。')} />
            ) : (
              <>
                {Object.keys(state.secret.registryConfig?.auths || {}).length > 1 && (
                  <Alert
                    type="info"
                    className="col-span-full"
                    message={
                      msg('当前有') +
                      ' ' +
                      Object.keys(state.secret.registryConfig!.auths!).length +
                      (' ' + msg('个仓库。此处仅编辑') + ' ') +
                      state.secret.registryOriginal +
                      msg('，其他条目保持原状，请在 YAML 中查看或调整。')
                    }
                  />
                )}
                <Field label={msg('仓库地址')}>
                  <Input
                    id="registry-server"
                    value={state.secret.registryServer}
                    onChange={(event) => patch({ secret: { ...state.secret!, registryServer: event.target.value } })}
                  />
                </Field>
                <Field label={msg('用户名')}>
                  <Input
                    value={state.secret.registryUsername}
                    onChange={(event) => patch({ secret: { ...state.secret!, registryUsername: event.target.value } })}
                  />
                </Field>
                <Field label={msg('密码')}>
                  <Input.Password
                    value={state.secret.registryPassword}
                    onChange={(event) => patch({ secret: { ...state.secret!, registryPassword: event.target.value } })}
                  />
                </Field>
                <Field label={msg('邮箱')}>
                  <Input
                    value={state.secret.registryEmail}
                    onChange={(event) => patch({ secret: { ...state.secret!, registryEmail: event.target.value } })}
                  />
                </Field>
              </>
            )
          ) : (
            <Field label={msg('敏感数据')} full>
              <DataFields
                secret
                source={existing}
                rows={state.secret.data}
                onChange={(data) => patch({ secret: { ...state.secret!, data } })}
              />
            </Field>
          )}
        </>
      ) : null}

      {config.key === 'configmaps' ? (
        <Field label={msg('配置数据')} full>
          <DataFields rows={state.data} onChange={(data) => patch({ data })} />
        </Field>
      ) : null}

      {config.key === 'ingresses' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <Field label="Ingress Class">
            <Input
              placeholder={msg('留空交由集群处理')}
              value={state.ingress.className}
              onChange={(event) => patch({ ingress: { ...state.ingress, className: event.target.value } })}
            />
          </Field>
          <div className="col-span-full">
            <Space className="mb-3">
              <Typography.Text strong>{msg('规则')}</Typography.Text>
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
                {msg('添加域名')}
              </Button>
            </Space>
            {state.ingress.rules.map((rule, ruleIndex) => (
              <div className="mb-2 p-3" key={ruleIndex}>
                <RowGrid className="mb-2">
                  <Input
                    value={rule.host}
                    placeholder={msg('域名')}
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
                    {msg('删除域名')}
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
                    <IngressBackend
                      id={'route-' + ruleIndex + '-' + pathIndex}
                      value={pathValue}
                      onChange={(next) =>
                        patch({
                          ingress: {
                            ...state.ingress,
                            rules: state.ingress.rules.map((item, i) =>
                              i === ruleIndex ? { ...item, paths: item.paths.map((v, j) => (j === pathIndex ? next : v)) } : item,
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
                  {msg('添加路径')}
                </Button>
              </div>
            ))}
          </div>
          <Field label={msg('TLS 证书')} full>
            {state.ingress.tls.map((tls, index) => (
              <RowGrid className="mb-2" key={index}>
                <Input
                  value={tls.hosts}
                  placeholder={msg('域名列表，逗号分隔')}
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
                  id={'tls-' + index}
                  status={tls.hosts.trim() && !tls.secretName.trim() ? 'error' : undefined}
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
                {tls.hosts.trim() && !tls.secretName.trim() && (
                  <Typography.Text type="danger">{msg('请为这些域名指定证书')}</Typography.Text>
                )}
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
              {msg('添加 TLS')}
            </Button>
          </Field>
          <p>{msg('域名 · 路径 · 服务 · 端口 · 证书')}</p>
          {ingressMappings(record(formObject(config, state, existing, editing).spec)).map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </>
      ) : null}

      {config.key === 'persistentvolumeclaims' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <ClaimFields value={state.pvc} source={existing} editing={editing} onChange={(pvc) => patch({ pvc })} />
        </>
      ) : null}

      {config.key === 'logconfigs' ? (
        <>
          <Divider className="col-span-full" size="small" />
          <LogConfigGuide
            key={issue?.target}
            expand={issue?.target.startsWith('log-')}
            state={state.logConfig}
            onChange={(logConfig) => patch({ logConfig })}
          />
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
  const msg = useMessage()

  const scope = useScopeState()
  // The write targets the version the scope's own cluster serves — same
  // doorway the list page reads through.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const guided = GUIDED_KEYS.has(config.key)
  const [mode, setMode] = useState<'guided' | 'yaml'>(guided ? 'guided' : 'yaml')
  const [source, setSource] = useState(existing)
  const [state, setState] = useState(() => guideState(config, existing, scope.namespace))
  const [issue, setIssue] = useState<GuideIssue>()
  const [initialResource] = useState(() => existing ?? (guided ? formObject(config, state) : defaultResourceYaml(config, scope.namespace)))
  const guidedResource = useMemo(
    () => (guided ? formObject(config, state, source, Boolean(name)) : initialResource),
    [config, guided, initialResource, name, source, state],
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
  const imageChanged =
    images.some((item, index) => item.image !== initialImages[index]?.image) &&
    images.every((item) => item.image.trim() && !/\s/.test(item.image))
  const patch = (next: Partial<GuideState>) => {
    setState((prev) => ({ ...prev, ...next }))
    setError('')
  }
  const switchMode = (next: 'guided' | 'yaml') => {
    try {
      if (next === 'guided') {
        const proposed = readEditorSource(config, yamlContent, scope.namespace, existing)
        const parsed = guideState(config, proposed, scope.namespace)
        formObject(config, parsed, proposed, editing)
        setSource(proposed)
        setState(parsed)
      } else {
        const invalid = guideIssue(config, state, source)
        if (invalid) {
          highlight(invalid)
          return
        }
        setYamlContent(toYAML(guidedResource))
      }
      setError('')
      setIssue(undefined)
      setMode(next)
    } catch (reason) {
      setError(msg('无法切换表单，YAML 已保留。') + userFacingError(reason))
    }
  }
  function highlight(problem: GuideIssue) {
    setIssue(problem)
    setError(problem.message)
    requestAnimationFrame(() => {
      const target = document.getElementById(problem.target)
      if (!target) return
      const first = target.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled]),button:not([disabled])') ?? target
      first.focus()
      first.scrollIntoView({ block: 'center' })
    })
  }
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
        if (!imageChanged) throw new Error(msg('请填写有效且有变化的镜像地址'))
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
      const resource = mode === 'yaml' ? readEditorSource(config, yamlContent, scope.namespace, existing) : guidedResource
      const target = resourceContext(scope, editing ? name || resource.metadata.name : resource.metadata.name)
      const result = editing
        ? await resourceApi.replace(effectiveConfig, target, resource)
        : await resourceApi.create(effectiveConfig, target, resource)
      return { result, targetName: resource.metadata.name }
    },
    onSuccess: async ({ targetName }) => {
      saved.current = true
      void message.success(updateImage ? msg('滚动更新已触发') : editing ? msg('资源配置已保存并应用') : msg('资源创建成功'))
      await Promise.all(
        ['resource-list', 'resource-detail', 'resource-editor', 'resource-related-pods'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, config.key] }),
        ),
      )
      await ctx.router.navigate(
        scopedPath(
          ctx,
          '/control/' +
            config.key +
            '/' +
            encodeURIComponent(targetName) +
            '/' +
            (updateImage && config.tabs.includes('pod') ? 'pod' : 'info'),
        ),
      )
    },
  })

  const submit = async () => {
    setError('')
    if (!ready) {
      setError(msg('请先选择集群和空间'))
      return
    }
    if (!updateImage && mode === 'guided') {
      const invalid = guideIssue(config, state, source)
      if (invalid) {
        highlight(invalid)
        return
      }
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

  const title = updateImage
    ? msg('滚动更新镜像')
    : editing
      ? msg('设置 {{0}}', name)
      : config.createLabel
        ? msg(config.createLabel)
        : msg('创建{{0}}', config.shortTitle)

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('资源控制台'), msg(config.title), updateImage ? msg('滚动更新') : editing ? msg('设置') : msg('创建')]}
        title={title}
        description={updateImage ? msg('更新容器镜像并触发一次滚动发布。') : msg(config.description)}
        actions={
          <>
            <Button
              onClick={() =>
                void ctx.router.navigate(
                  scopedPath(ctx, editing ? `/control/${config.key}/${encodeURIComponent(name!)}/info` : `/control/${config.key}/list`),
                )
              }
            >
              {msg('取消')}
            </Button>
            <Button
              type="primary"
              icon={<Save size={14} />}
              disabled={!ready || (updateImage && !imageChanged)}
              loading={submitting}
              onClick={() => void submit()}
            >
              {editing ? msg('保存并应用') : msg('确认创建')}
            </Button>
          </>
        }
      />
      {!ready ? <Alert className="mb-4" type="warning" showIcon message={msg('请先选择集群和空间')} /> : null}
      {error ? <Alert className="mb-4" type="error" showIcon message={error} /> : null}

      {updateImage ? (
        <Panel>
          <PanelBody>
            <Section title={msg('容器镜像')}>
              <p>{msg('请填写新的业务容器镜像。Init 镜像可在设置中修改。提交后到关联 Pod 查看正在运行的镜像和就绪状态。')}</p>
              {images.map((image, index) => (
                <RowGrid className="mb-2" key={image.name || index}>
                  <label>
                    {image.name} {msg('当前镜像')}
                    <Input value={initialImages[index]?.image} readOnly />
                  </label>
                  <Input
                    aria-label={image.name + (' ' + msg('新镜像'))}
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
              {!images.length ? <Typography.Text type="secondary">{msg('当前工作负载未发现可更新的容器。')}</Typography.Text> : null}
            </Section>
          </PanelBody>
        </Panel>
      ) : (
        <>
          <Panel className="mb-4">
            <PanelToolbar
              start={
                <div className="grid gap-1">
                  <Typography.Text strong>{msg('配置方式')}</Typography.Text>
                  <Typography.Paragraph type="secondary" styles={{ root: { marginBottom: 0 } }}>
                    {msg('常用字段使用表单，高级字段切换 YAML 编辑。')}
                  </Typography.Paragraph>
                </div>
              }
              end={
                <Segmented
                  value={mode}
                  options={[
                    { label: msg('表单配置'), value: 'guided', disabled: !GUIDED_KEYS.has(config.key) },
                    { label: msg('YAML 编辑'), value: 'yaml' },
                  ]}
                  onChange={(value) => switchMode(value as 'guided' | 'yaml')}
                />
              }
            />
          </Panel>
          {editing && config.key !== 'secrets' && (
            <details>
              <summary>{msg('查看提交差异')}</summary>
              <pre className="overflow-auto max-h-64">
                {changedLines(toYAML(initialResource), mode === 'guided' ? toYAML(guidedResource) : yamlContent) || msg('尚无差异')}
              </pre>
            </details>
          )}
          {mode === 'guided' ? (
            <Panel>
              <PanelBody>
                <GuidedResourceEditor
                  key={`${config.key}-${existing?.metadata.uid || 'new'}`}
                  config={config}
                  existing={source}
                  editing={editing}
                  state={state}
                  patch={patch}
                  issue={issue}
                />
              </PanelBody>
            </Panel>
          ) : (
            <Panel>
              <PanelBody>
                <Space className="mb-3">
                  <Tag icon={<FileCode2 size={12} />}>YAML</Tag>
                  <Typography.Text type="secondary">{msg('支持 Kubernetes 完整对象结构。')}</Typography.Text>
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
  const msg = useMessage()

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
        {scope.error ? (
          <ErrorState title={msg('工作空间加载失败')} description={scope.error} />
        ) : (
          <LoadingState text={msg('正在加载工作空间…')} />
        )}
      </div>
    )
  }
  if (editing && detailQuery.isLoading) {
    return (
      <div className="min-h-40">
        <LoadingState text={msg('正在加载资源…')} />
      </div>
    )
  }
  if (detailQuery.isError) {
    return <ErrorState title={msg('资源加载失败')} description={userFacingError(detailQuery.error)} />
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
  const msg = useMessage()

  const config = getResourceConfig(params.workload || '')
  if (!config) return <ErrorState title={msg('未知资源类型')} />
  return <ResourceEditorPage ctx={ctx} config={config} name={params.instance} updateImage={updateImage} />
}
