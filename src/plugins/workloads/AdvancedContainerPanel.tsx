import { msg, useMessage } from '@/shell/i18n/messages'
import { lines } from '@/domain/workload'
import { probeIssue } from '@/domain/workload-checks'
import { Button, Input, InputNumber, Select, Switch, Typography } from 'antd'
import { Minus, Plus } from 'lucide-react'
import { Card, Field, FieldGrid, GroupTitle, RowGrid } from '@/shell/components/primitives.tsx'
import type { ContainerForm, EnvVarForm, ProbeForm, VolumeMountForm } from '@/domain/workload'

/** The environment-variable sources the console offers, in the platform's own words. */
const ENV_SOURCES: Array<{ value: EnvVarForm['source']; label: string }> = [
  {
    value: 'value',
    get label() {
      return msg('固定值')
    },
  },
  {
    value: 'secretKeyRef',
    get label() {
      return msg('Secret 键引用')
    },
  },
  {
    value: 'configMapKeyRef',
    get label() {
      return msg('ConfigMap 键引用')
    },
  },
  {
    value: 'fieldRef',
    get label() {
      return msg('Pod 字段引用')
    },
  },
  {
    value: 'resourceFieldRef',
    get label() {
      return msg('容器资源引用')
    },
  },
]

const PROBE_METHODS: Array<{ value: ProbeForm['method']; label: string }> = [
  { value: 'httpGet', label: 'HTTP GET' },
  {
    value: 'tcpSocket',
    get label() {
      return msg('TCP 端口')
    },
  },
  {
    value: 'exec',
    get label() {
      return msg('执行命令')
    },
  },
]

const PROTOCOLS: Array<{ value: 'TCP' | 'UDP' | 'SCTP' }> = [{ value: 'TCP' }, { value: 'UDP' }, { value: 'SCTP' }]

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
export function AdvancedContainerPanel({
  container,
  containerIndex,
  volumes,
  onChange,
}: {
  container: ContainerForm
  containerIndex: number
  volumes: string[]
  onChange: (next: ContainerForm) => void
}) {
  const msg = useMessage()

  const patch = (next: Partial<ContainerForm>) => onChange({ ...container, ...next })

  return (
    <Card>
      <GroupTitle span={false}>{msg('端口')}</GroupTitle>
      {container.ports.map((port, index) => (
        <RowGrid className="mb-2" key={index}>
          <Input
            value={port.name}
            placeholder={msg('端口名，例如 http')}
            onChange={(event) =>
              patch({ ports: container.ports.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })
            }
          />
          <InputNumber
            min={1}
            max={65535}
            className="w-full"
            id={'port-' + index + '-' + containerIndex}
            placeholder={msg('容器端口')}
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
            aria-label={msg('删除端口')}
            onClick={() => patch({ ports: container.ports.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button icon={<Plus size={14} />} onClick={() => patch({ ports: [...container.ports, { name: '', port: 0, protocol: 'TCP' }] })}>
        {msg('添加端口')}
      </Button>
      <GroupTitle span={false}>{msg('环境变量')}</GroupTitle>
      {container.env.map((env, index) => (
        <RowGrid className="mb-2" key={index}>
          <Input
            id={'env-' + index + '-' + containerIndex}
            value={env.name}
            placeholder={msg('变量名')}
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
              placeholder={msg('变量值')}
              onChange={(event) =>
                patch({ env: container.env.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
              }
            />
          ) : (
            <>
              {env.source !== 'fieldRef' && (
                <Input
                  value={env.refName}
                  placeholder={env.source === 'resourceFieldRef' ? msg('容器名称（可选）') : msg('来源对象名称')}
                  onChange={(event) =>
                    patch({ env: container.env.map((item, i) => (i === index ? { ...item, refName: event.target.value } : item)) })
                  }
                />
              )}
              <Input
                value={env.refKey}
                placeholder={
                  env.source === 'resourceFieldRef'
                    ? msg('资源，例如 limits.cpu')
                    : env.source === 'fieldRef'
                      ? msg('字段路径，例如 metadata.name')
                      : msg('键')
                }
                onChange={(event) =>
                  patch({ env: container.env.map((item, i) => (i === index ? { ...item, refKey: event.target.value } : item)) })
                }
              />
            </>
          )}
          {(env.source === 'secretKeyRef' || env.source === 'configMapKeyRef') && (
            <label className="flex items-center gap-1 text-xs text-ink-weak">
              <Switch
                size="small"
                checked={env.optional}
                onChange={(optional) => patch({ env: container.env.map((item, i) => (i === index ? { ...item, optional } : item)) })}
              />
              {msg('可选')}
            </label>
          )}
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label={msg('删除环境变量')}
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
        {msg('添加环境变量')}
      </Button>
      <GroupTitle span={false}>{msg('挂载卷')}</GroupTitle>
      <p>{msg('先在 Pod 设置定义卷。挂载路径请填绝对路径，子路径为卷内相对路径，启用只读后容器不能写入。')}</p>
      {container.mounts.map((mount, index) => (
        <RowGrid className="mb-2" key={index}>
          <Select
            showSearch
            options={volumes.filter(Boolean).map((value) => ({ value }))}
            value={mount.volumeName || undefined}
            placeholder={msg('选择已定义卷')}
            onChange={(volumeName) => patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, volumeName } : item)) })}
          />
          <Input
            id={'mount-' + index + '-' + containerIndex}
            status={mount.mountPath.startsWith('/') && volumes.includes(mount.volumeName) ? undefined : 'error'}
            value={mount.mountPath}
            placeholder="/data"
            onChange={(event) =>
              patch({ mounts: container.mounts.map((item, i) => (i === index ? { ...item, mountPath: event.target.value } : item)) })
            }
          />
          <Input
            value={mount.subPath}
            placeholder={msg('子路径（可选）')}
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
            {msg('只读')}
          </label>
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label={msg('删除挂载卷')}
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
        {msg('添加挂载卷')}
      </Button>
      <GroupTitle span={false}>{msg('启动命令')}</GroupTitle>
      <FieldGrid>
        <Field label={msg('命令（entrypoint）')} full>
          <Input.TextArea
            rows={2}
            value={container.command}
            placeholder={msg('每行一个参数，对应容器的 command')}
            onChange={(event) => patch({ command: event.target.value })}
          />
        </Field>
        <Field label={msg('参数（args）')} full>
          <Input.TextArea
            rows={2}
            value={container.args}
            placeholder={msg('每行一个参数')}
            onChange={(event) => patch({ args: event.target.value })}
          />
        </Field>
        <pre className="col-span-full overflow-auto">
          command = {JSON.stringify(lines(container.command))}
          {'\n'}args = {JSON.stringify(lines(container.args))}
        </pre>
      </FieldGrid>

      {(['liveness', 'readiness', 'startup'] as const).map((kind) => {
        const probe = container[kind]
        const label = kind === 'liveness' ? msg('存活探针') : kind === 'readiness' ? msg('就绪探针') : msg('启动探针')
        const update = (next: Partial<ProbeForm>) => patch({ [kind]: { ...probe, ...next } })
        return (
          <div key={kind} tabIndex={-1} id={kind + '-' + containerIndex}>
            {probeIssue(probe, kind === 'readiness') && (
              <Typography.Text type="danger">{probeIssue(probe, kind === 'readiness')}</Typography.Text>
            )}
            <GroupTitle span={false}>{label}</GroupTitle>
            <div className="mb-2 flex items-center gap-2">
              <Switch checked={probe.enabled} onChange={(enabled) => update({ enabled })} />
              <Typography.Text type="secondary" className="text-xs">
                {probe.enabled ? msg('已启用') : msg('未启用时不会写入该探针')}
              </Typography.Text>
            </div>
            {probe.enabled ? (
              <FieldGrid>
                <Field label={msg('探测方式')}>
                  <Select value={probe.method} options={PROBE_METHODS} onChange={(method) => update({ method })} />
                </Field>
                {probe.method === 'exec' ? (
                  <Field label={msg('执行命令')}>
                    <Input.TextArea
                      rows={3}
                      value={probe.command}
                      placeholder={msg('每行一个参数')}
                      onChange={(event) => update({ command: event.target.value })}
                    />
                    <pre>{JSON.stringify(lines(probe.command))}</pre>
                  </Field>
                ) : (
                  <>
                    <Field label={msg('端口')}>
                      <InputNumber
                        min={1}
                        max={65535}
                        className="w-full"
                        value={probe.port || undefined}
                        onChange={(value) => update({ port: Number(value ?? 0) })}
                      />
                    </Field>
                    {probe.method === 'httpGet' ? (
                      <Field label={msg('HTTP 路径')}>
                        <Input value={probe.path} placeholder="/healthz" onChange={(event) => update({ path: event.target.value })} />
                      </Field>
                    ) : null}
                    <Field label={msg('主机（可选）')}>
                      <Input
                        value={probe.host}
                        placeholder={msg('留空表示 Pod 自身')}
                        onChange={(event) => update({ host: event.target.value })}
                      />
                    </Field>
                  </>
                )}
                <Field label={msg('初始延迟（秒）')}>
                  <InputNumber
                    min={0}
                    className="w-full"
                    value={probe.initialDelaySeconds}
                    onChange={(value) => update({ initialDelaySeconds: Number(value ?? 0) })}
                  />
                </Field>
                <Field label={msg('探测间隔（秒）')}>
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.periodSeconds}
                    onChange={(value) => update({ periodSeconds: Number(value ?? 1) })}
                  />
                </Field>
                <Field label={msg('超时（秒）')}>
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.timeoutSeconds}
                    onChange={(value) => update({ timeoutSeconds: Number(value ?? 1) })}
                  />
                </Field>
                <Field label={msg('失败阈值')}>
                  <InputNumber
                    min={1}
                    className="w-full"
                    value={probe.failureThreshold}
                    onChange={(value) => update({ failureThreshold: Number(value ?? 1) })}
                  />
                </Field>
                <Field label={msg('成功阈值')}>
                  <InputNumber
                    min={1}
                    className="w-full"
                    max={kind === 'readiness' ? undefined : 1}
                    value={probe.successThreshold}
                    onChange={(value) => update({ successThreshold: Number(value ?? 1) })}
                  />
                </Field>
              </FieldGrid>
            ) : null}
          </div>
        )
      })}
    </Card>
  )
}
