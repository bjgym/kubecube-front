import { Button, Divider, Input, InputNumber, Select, Switch, Typography } from 'antd'
import type { ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Field, FieldGrid, RowGrid } from '@/shell/components/primitives.tsx'
import type { ContainerForm, EnvVarForm, ProbeForm, VolumeMountForm } from '@/domain/workload'

/** The environment-variable sources the console offers, in the platform's own words. */
const ENV_SOURCES: Array<{ value: EnvVarForm['source']; label: string }> = [
  { value: 'value', label: '固定值' },
  { value: 'secretKeyRef', label: 'Secret 键引用' },
  { value: 'configMapKeyRef', label: 'ConfigMap 键引用' },
  { value: 'fieldRef', label: 'Pod 字段引用' },
  { value: 'resourceFieldRef', label: '容器资源引用' },
]

const PROBE_METHODS: Array<{ value: ProbeForm['method']; label: string }> = [
  { value: 'httpGet', label: 'HTTP GET' },
  { value: 'tcpSocket', label: 'TCP 端口' },
  { value: 'exec', label: '执行命令' },
]

const PROTOCOLS: Array<{ value: 'TCP' | 'UDP' | 'SCTP' }> = [{ value: 'TCP' }, { value: 'UDP' }, { value: 'SCTP' }]

/** A labelled break inside the panel; `Divider` no longer takes an orientation. */
function GroupTitle({ children }: { children: ReactNode }) {
  return (
    <div className="mt-4 mb-2">
      <Typography.Text strong>{children}</Typography.Text>
      <Divider className="!my-1" size="small" />
    </div>
  )
}

/**
 * The nine container settings the guided form was missing.
 *
 * The Vue wizard had a per-container advanced panel: ports, environment
 * variables from five sources, volume mounts, command and arguments, and three
 * probes with five thresholds each. The React wizard rendered five fields --
 * name, image, kind, CPU request, memory request -- and told the operator to
 * switch to YAML for the rest. A guided form that cannot express the field is
 * not a guided form for that field, per `parity/README.md`'s own rule.
 *
 * The model already had all of it (`domain/workload.ts`); this is only the
 * surface that edits it.
 */
export function AdvancedContainerPanel({ container, onChange }: { container: ContainerForm; onChange: (next: ContainerForm) => void }) {
  const patch = (next: Partial<ContainerForm>) => onChange({ ...container, ...next })

  return (
    <div className="rounded-md border border-line-soft p-3">
      <GroupTitle>端口</GroupTitle>
      {container.ports.map((port, index) => (
        <RowGrid className="mb-2" key={index}>
          <Input
            value={port.name}
            placeholder="端口名，例如 http"
            onChange={(event) =>
              patch({ ports: container.ports.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })
            }
          />
          <InputNumber
            min={1}
            max={65535}
            className="w-full"
            placeholder="容器端口"
            value={port.port || undefined}
            onChange={(value) =>
              patch({ ports: container.ports.map((item, i) => (i === index ? { ...item, port: Number(value ?? 0) } : item)) })
            }
          />
          <Select
            value={port.protocol}
            options={PROTOCOLS}
            onChange={(protocol) => patch({ ports: container.ports.map((item, i) => (i === index ? { ...item, protocol } : item)) })}
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label="删除端口"
            onClick={() => patch({ ports: container.ports.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button icon={<Plus size={14} />} onClick={() => patch({ ports: [...container.ports, { name: '', port: 0, protocol: 'TCP' }] })}>
        添加端口
      </Button>
      <GroupTitle>环境变量</GroupTitle>
      {container.env.map((env, index) => (
        <RowGrid className="mb-2" key={index}>
          <Input
            value={env.name}
            placeholder="变量名"
            onChange={(event) =>
              patch({ env: container.env.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })
            }
          />
          <Select
            value={env.source}
            options={ENV_SOURCES}
            onChange={(source) => patch({ env: container.env.map((item, i) => (i === index ? { ...item, source } : item)) })}
          />
          {env.source === 'value' ? (
            <Input
              value={env.value}
              placeholder="变量值"
              onChange={(event) =>
                patch({ env: container.env.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
              }
            />
          ) : (
            <>
              <Input
                value={env.refName}
                placeholder={env.source === 'fieldRef' || env.source === 'resourceFieldRef' ? '字段路径' : '来源对象名称'}
                onChange={(event) =>
                  patch({ env: container.env.map((item, i) => (i === index ? { ...item, refName: event.target.value } : item)) })
                }
              />
              {env.source !== 'fieldRef' ? (
                <Input
                  value={env.refKey}
                  placeholder={env.source === 'resourceFieldRef' ? '资源名' : '键'}
                  onChange={(event) =>
                    patch({ env: container.env.map((item, i) => (i === index ? { ...item, refKey: event.target.value } : item)) })
                  }
                />
              ) : null}
            </>
          )}
          <label className="flex items-center gap-1 text-xs text-ink-weak">
            <Switch
              size="small"
              checked={env.optional}
              onChange={(optional) => patch({ env: container.env.map((item, i) => (i === index ? { ...item, optional } : item)) })}
            />
            可选
          </label>
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label="删除环境变量"
            onClick={() => patch({ env: container.env.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button
        icon={<Plus size={14} />}
        onClick={() =>
          patch({ env: [...container.env, { name: '', source: 'value', value: '', refName: '', refKey: '', optional: false }] })
        }
      >
        添加环境变量
      </Button>
      <GroupTitle>挂载卷</GroupTitle>
      {container.mounts.map((mount, index) => (
        <RowGrid className="mb-2" key={index}>
          <Input
            value={mount.volumeName}
            placeholder="卷名称（在 Pod 设置里定义）"
            onChange={(event) =>
              patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, volumeName: event.target.value } : item)) })
            }
          />
          <Input
            value={mount.mountPath}
            placeholder="/data"
            onChange={(event) =>
              patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, mountPath: event.target.value } : item)) })
            }
          />
          <Input
            value={mount.subPath}
            placeholder="子路径（可选）"
            onChange={(event) =>
              patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, subPath: event.target.value } : item)) })
            }
          />
          <label className="flex items-center gap-1 text-xs text-ink-weak">
            <Switch
              size="small"
              checked={mount.readOnly}
              onChange={(readOnly) => patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, readOnly } : item)) })}
            />
            只读
          </label>
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label="删除挂载卷"
            onClick={() => patch({ mounts: container.mounts.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button
        icon={<Plus size={14} />}
        onClick={() =>
          patch({
            mounts: [...container.mounts, { volumeName: '', mountPath: '', subPath: '', readOnly: false } satisfies VolumeMountForm],
          })
        }
      >
        添加挂载卷
      </Button>
      <GroupTitle>启动命令</GroupTitle>
      <FieldGrid>
        <Field label="命令（entrypoint）" full>
          <Input.TextArea
            rows={2}
            value={container.command}
            placeholder="每行一个参数，对应容器的 command"
            onChange={(event) => patch({ command: event.target.value })}
          />
        </Field>
        <Field label="参数（args）" full>
          <Input.TextArea
            rows={2}
            value={container.args}
            placeholder="每行一个参数"
            onChange={(event) => patch({ args: event.target.value })}
          />
        </Field>
      </FieldGrid>

      {(['liveness', 'readiness', 'startup'] as const).map((kind) => {
        const probe = container[kind]
        const label = kind === 'liveness' ? '存活探针' : kind === 'readiness' ? '就绪探针' : '启动探针'
        const update = (next: Partial<ProbeForm>) => patch({ [kind]: { ...probe, ...next } })
        return (
          <div key={kind}>
            <GroupTitle>{label}</GroupTitle>
            <div className="mb-2 flex items-center gap-2">
              <Switch checked={probe.enabled} onChange={(enabled) => update({ enabled })} />
              <Typography.Text type="secondary" className="text-xs">
                {probe.enabled ? '已启用' : '未启用时不会写入该探针'}
              </Typography.Text>
            </div>
            {probe.enabled ? (
              <FieldGrid>
                <Field label="探测方式">
                  <Select value={probe.method} options={PROBE_METHODS} onChange={(method) => update({ method })} />
                </Field>
                {probe.method === 'exec' ? (
                  <Field label="执行命令">
                    <Input value={probe.command} placeholder="每行一个参数" onChange={(event) => update({ command: event.target.value })} />
                  </Field>
                ) : (
                  <>
                    <Field label="端口">
                      <InputNumber
                        min={1}
                        max={65535}
                        className="w-full"
                        value={probe.port || undefined}
                        onChange={(value) => update({ port: Number(value ?? 0) })}
                      />
                    </Field>
                    {probe.method === 'httpGet' ? (
                      <Field label="HTTP 路径">
                        <Input value={probe.path} placeholder="/healthz" onChange={(event) => update({ path: event.target.value })} />
                      </Field>
                    ) : null}
                    <Field label="主机（可选）">
                      <Input
                        value={probe.host}
                        placeholder="留空表示 Pod 自身"
                        onChange={(event) => update({ host: event.target.value })}
                      />
                    </Field>
                  </>
                )}
                <Field label="初始延迟（秒）">
                  <InputNumber
                    min={0}
                    className="w-full"
                    value={probe.initialDelaySeconds}
                    onChange={(value) => update({ initialDelaySeconds: Number(value ?? 0) })}
                  />
                </Field>
                <Field label="探测间隔（秒）">
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.periodSeconds}
                    onChange={(value) => update({ periodSeconds: Number(value ?? 1) })}
                  />
                </Field>
                <Field label="超时（秒）">
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.timeoutSeconds}
                    onChange={(value) => update({ timeoutSeconds: Number(value ?? 1) })}
                  />
                </Field>
                <Field label="失败阈值">
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.failureThreshold}
                    onChange={(value) => update({ failureThreshold: Number(value ?? 1) })}
                  />
                </Field>
                <Field label="成功阈值">
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.successThreshold}
                    onChange={(value) => update({ successThreshold: Number(value ?? 1) })}
                  />
                </Field>
              </FieldGrid>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
