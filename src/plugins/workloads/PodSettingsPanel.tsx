import { msg, useMessage } from '@/shell/i18n/messages'
import { ConfigProvider } from 'antd'
import type { ContainerForm, AffinityExpressionForm } from '@/domain/workload'
import { useResourceOptions } from './useResourceOptions'
import { Button, Input, InputNumber, Select, Switch, Typography } from 'antd'
import { Minus, Plus } from 'lucide-react'
import { Fragment } from 'react'
import { Field, FieldGrid, GroupTitle, RowGrid } from '@/shell/components/primitives.tsx'
import type { AffinityTermForm, PodVolumeForm, TolerationForm, VolumeClaimTemplateForm, WorkloadPodForm } from '@/domain/workload'
import { newAffinityTerm } from '@/domain/workload'

const VOLUME_TYPES: Array<{ value: PodVolumeForm['type']; label: string }> = [
  {
    value: 'persistentVolumeClaim',
    get label() {
      return msg('已有 PVC')
    },
  },
  { value: 'configMap', label: 'ConfigMap' },
  { value: 'secret', label: 'Secret' },
  {
    value: 'emptyDir',
    get label() {
      return msg('emptyDir 临时卷')
    },
  },
  {
    value: 'hostPath',
    get label() {
      return msg('hostPath 主机路径')
    },
  },
  {
    value: 'other',
    get label() {
      return msg('其他（保持原有定义）')
    },
  },
]

const HOST_PATH_TYPES = ['', 'DirectoryOrCreate', 'Directory', 'FileOrCreate', 'File', 'Socket', 'CharDevice', 'BlockDevice']

const EFFECTS: Array<{ value: TolerationForm['effect']; label: string }> = [
  {
    value: '',
    get label() {
      return msg('全部')
    },
  },
  { value: 'NoSchedule', label: 'NoSchedule' },
  { value: 'PreferNoSchedule', label: 'PreferNoSchedule' },
  { value: 'NoExecute', label: 'NoExecute' },
]

function newVolume(index: number): PodVolumeForm {
  return {
    name: `volume-${index}`,
    type: 'emptyDir',
    source: '',
    medium: '',
    sizeLimit: '',
    hostPathType: '',
    readOnly: false,
    optional: false,
    raw: {},
  }
}

function newToleration(): TolerationForm {
  return { key: '', operator: 'Equal', value: '', effect: '' }
}

function newClaim(index: number): VolumeClaimTemplateForm {
  return { name: `data-${index}`, storageClassName: '', storage: '10Gi', accessMode: 'ReadWriteOnce' }
}

/**
 * The Pod-level settings the guided workload form was missing.
 *
 * The Vue wizard had a Pod settings tab: six volume types with medium,
 * sizeLimit, hostPathType, read-only and optional; imagePullSecrets; a
 * hostNetwork switch; a node selector; three affinity groups and tolerations;
 * and the per-kind update policy (RollingUpdate with maxUnavailable/maxSurge,
 * OnDelete with partition, Job backoff, CronJob concurrency and history).
 *
 * The React model (`domain/workload.ts`) already carried all of it and
 * `buildWorkloadSpec` already wrote it, but nothing on screen could set a
 * value: the form passed a stored object's own values through untouched, so an
 * operator could see a Pod's volumes in YAML and not change them here.
 */
export function PodSettingsPanel({
  containers = [],
  editing = false,
  pod,
  onChange,
  configKey,
}: {
  containers?: ContainerForm[]
  editing?: boolean
  pod: WorkloadPodForm
  onChange: (next: WorkloadPodForm) => void
  configKey: string
}) {
  const msg = useMessage()

  const patch = (next: Partial<WorkloadPodForm>) => onChange({ ...pod, ...next })
  const isStatefulSet = configKey === 'statefulsets'
  const isDaemonSet = configKey === 'daemonsets'
  const isJob = configKey === 'jobs'
  const isCronJob = configKey === 'cronjobs'
  const secrets = useResourceOptions('secrets')
  const references = (name: string) => containers.filter((c) => c.mounts.some((m) => m.volumeName === name)).map((c) => c.name)

  return (
    <FieldGrid>
      <GroupTitle>{msg('存储卷')}</GroupTitle>
      {pod.volumes.map((volume, index) => (
        <Fragment key={`volume-${index}`}>
          <RowGrid className="col-span-full mb-2">
            <Input
              id={'volume-' + index}
              value={volume.name}
              placeholder={msg('卷名称')}
              onChange={(event) =>
                patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })
              }
            />
            <Select
              value={volume.type}
              options={VOLUME_TYPES}
              onChange={(type) => patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, type } : item)) })}
            />
            {volume.type === 'other' ? (
              <Typography.Text type="secondary" className="text-xs">
                {msg('已有定义会被原样保留')}
              </Typography.Text>
            ) : (
              <Input
                value={volume.source}
                placeholder={
                  volume.type === 'persistentVolumeClaim'
                    ? msg('PVC 名称')
                    : volume.type === 'hostPath'
                      ? '/var/log'
                      : volume.type === 'emptyDir'
                        ? msg('可选：内存介质填 Memory')
                        : msg('ConfigMap / Secret 名称')
                }
                onChange={(event) =>
                  patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, source: event.target.value } : item)) })
                }
              />
            )}
            {volume.type === 'emptyDir' ? (
              <Input
                value={volume.sizeLimit}
                placeholder={msg('容量上限，例如 1Gi（可选）')}
                onChange={(event) =>
                  patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, sizeLimit: event.target.value } : item)) })
                }
              />
            ) : null}
            {volume.type === 'hostPath' ? (
              <Select
                value={volume.hostPathType || ''}
                options={HOST_PATH_TYPES.map((value) => ({ value, label: value || msg('默认（不填）') }))}
                onChange={(hostPathType) =>
                  patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, hostPathType } : item)) })
                }
              />
            ) : null}
            {['configMap', 'secret'].includes(volume.type) ? (
              <label className="flex items-center gap-1 text-xs text-ink-weak">
                <Switch
                  size="small"
                  checked={volume.optional}
                  onChange={(optional) => patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, optional } : item)) })}
                />
                {msg('可选')}
              </label>
            ) : null}
            <Button
              disabled={!!references(volume.name).length}
              type="text"
              danger
              icon={<Minus size={14} />}
              aria-label={msg('删除存储卷')}
              onClick={() => patch({ volumes: pod.volumes.filter((_item, i) => i !== index) })}
            />
          </RowGrid>
          {references(volume.name).length > 0 && (
            <p className="col-span-full">
              {msg('请先解除挂载后再删除卷')} {volume.name}
              {msg('。使用容器为')} {references(volume.name).join(msg('、'))}
            </p>
          )}
        </Fragment>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ volumes: [...pod.volumes, newVolume(pod.volumes.length + 1)] })}>
          {msg('添加存储卷')}
        </Button>
      </div>

      {isStatefulSet ? (
        <>
          <GroupTitle>{msg('存储卷模板（StatefulSet）')}</GroupTitle>
          <p className="col-span-full">
            {editing
              ? msg('已有 StatefulSet 的存储卷模板不可修改。如需变更，请规划迁移后重建。')
              : msg('删除最后一个模板后不会创建卷申领。')}
          </p>
          <ConfigProvider componentDisabled={editing}>
            {pod.volumeClaimTemplates.map((claim, index) => (
              <RowGrid className="col-span-full mb-2" key={`claim-${index}`}>
                <Input
                  id={'claim-' + index}
                  value={claim.name}
                  placeholder={msg('模板名称')}
                  onChange={(event) =>
                    patch({
                      volumeClaimTemplates: pod.volumeClaimTemplates.map((item, i) =>
                        i === index ? { ...item, name: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Input
                  value={claim.storageClassName}
                  placeholder={msg('StorageClass（可选）')}
                  onChange={(event) =>
                    patch({
                      volumeClaimTemplates: pod.volumeClaimTemplates.map((item, i) =>
                        i === index ? { ...item, storageClassName: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Input
                  value={claim.storage}
                  placeholder={msg('容量，例如 10Gi')}
                  onChange={(event) =>
                    patch({
                      volumeClaimTemplates: pod.volumeClaimTemplates.map((item, i) =>
                        i === index ? { ...item, storage: event.target.value } : item,
                      ),
                    })
                  }
                />
                <Select
                  value={claim.accessMode}
                  options={['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany'].map((value) => ({ value }))}
                  onChange={(accessMode) =>
                    patch({
                      volumeClaimTemplates: pod.volumeClaimTemplates.map((item, i) =>
                        i === index ? { ...item, accessMode: accessMode as VolumeClaimTemplateForm['accessMode'] } : item,
                      ),
                    })
                  }
                />
                <Button
                  type="text"
                  danger
                  icon={<Minus size={14} />}
                  aria-label={msg('删除存储卷模板')}
                  onClick={() => patch({ volumeClaimTemplates: pod.volumeClaimTemplates.filter((_item, i) => i !== index) })}
                />
              </RowGrid>
            ))}
            <div className="col-span-full">
              <Button
                icon={<Plus size={14} />}
                onClick={() =>
                  patch({ volumeClaimTemplates: [...pod.volumeClaimTemplates, newClaim(pod.volumeClaimTemplates.length + 1)] })
                }
              >
                {msg('添加存储卷模板')}
              </Button>
            </div>
          </ConfigProvider>
        </>
      ) : null}

      <GroupTitle>{msg('拉取与网络')}</GroupTitle>
      <Field label={msg('镜像拉取凭据（imagePullSecrets）')}>
        <Select
          mode="tags"
          options={secrets.data
            ?.filter((item) => ['kubernetes.io/dockerconfigjson', 'kubernetes.io/dockercfg'].includes(String(item.type)))
            .map((item) => ({ value: item.metadata.name }))}
          loading={secrets.isLoading}
          value={pod.imagePullSecrets}
          placeholder={msg('输入 Secret 名称后回车')}
          onChange={(imagePullSecrets) => patch({ imagePullSecrets: imagePullSecrets.map(String) })}
        />
        <Typography.Text type="secondary">
          {secrets.isError
            ? msg('无法读取当前空间的 Secret，仍可输入名称后回车。')
            : msg('选择当前空间镜像仓库凭据，或输入 Secret 名称后回车。')}
        </Typography.Text>
      </Field>
      <Field label={msg('使用主机网络（hostNetwork）')}>
        <div className="flex items-center gap-2">
          <Switch checked={pod.hostNetwork} onChange={(hostNetwork) => patch({ hostNetwork })} />
          <Typography.Text type="secondary" className="text-xs">
            {pod.hostNetwork ? msg('Pod 与宿主共享网络命名空间') : msg('使用集群网络')}
          </Typography.Text>
        </div>
      </Field>

      <GroupTitle>{msg('调度')}</GroupTitle>
      <GroupTitle>{msg('节点选择器（nodeSelector）')}</GroupTitle>
      {pod.nodeSelector.map((row, index) => (
        <RowGrid className="col-span-full mb-2" key={`selector-${index}`}>
          <Input
            id={'node-' + index}
            value={row.key}
            placeholder={msg('标签键，例如 kubernetes.io/os')}
            onChange={(event) =>
              patch({ nodeSelector: pod.nodeSelector.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
            }
          />
          <Input
            value={row.value}
            placeholder={msg('标签值，例如 linux')}
            onChange={(event) =>
              patch({ nodeSelector: pod.nodeSelector.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
            }
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label={msg('删除节点选择器')}
            onClick={() => patch({ nodeSelector: pod.nodeSelector.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ nodeSelector: [...pod.nodeSelector, { key: '', value: '' }] })}>
          {msg('添加节点选择器')}
        </Button>
      </div>

      {(
        [
          ['nodeAffinity', msg('节点亲和性')],
          ['podAffinity', msg('Pod 亲和性')],
          ['podAntiAffinity', msg('Pod 反亲和性')],
        ] as const
      ).map(([field, label]) => (
        <Fragment key={`affinity-${field}`}>
          <GroupTitle>{label}</GroupTitle>
          {pod[field].map((term: AffinityTermForm, index: number) => {
            const update = (changes: Partial<AffinityTermForm>) =>
              patch({ [field]: pod[field].map((item, i) => (i === index ? { ...item, ...changes } : item)) })
            const expression = (n: number, partial: Partial<AffinityExpressionForm>) =>
              update({ expressions: term.expressions.map((v, i) => (i === n ? { ...v, ...partial } : v)) })
            return (
              <div className="col-span-full" key={index} id={field + '-' + index} tabIndex={-1}>
                <RowGrid className="mb-2">
                  <Select
                    aria-label={label + msg('强度')}
                    value={term.weight === undefined ? 'hard' : 'soft'}
                    options={[
                      { label: msg('必须满足'), value: 'hard' },
                      { label: msg('尽量满足'), value: 'soft' },
                    ]}
                    onChange={(v) => update({ weight: v === 'soft' ? 1 : undefined })}
                  />
                  {term.weight !== undefined && (
                    <InputNumber
                      aria-label={msg('偏好权重')}
                      min={1}
                      max={100}
                      value={term.weight}
                      onChange={(weight) => update({ weight: weight ?? 1 })}
                    />
                  )}
                  {field !== 'nodeAffinity' && (
                    <>
                      <Input
                        value={term.topologyKey}
                        placeholder={msg('拓扑键')}
                        onChange={(e) => update({ topologyKey: e.target.value })}
                      />
                      <Input
                        value={term.namespace}
                        placeholder={msg('命名空间，逗号分隔')}
                        onChange={(e) => update({ namespace: e.target.value })}
                      />
                    </>
                  )}
                  <Button onClick={() => update({ expressions: [...term.expressions, { key: '', operator: 'In', value: '' }] })}>
                    {msg('添加标签条件')}
                  </Button>
                  <Button
                    danger
                    aria-label={msg('删除') + label}
                    onClick={() => patch({ [field]: pod[field].filter((_, i) => i !== index) })}
                  >
                    {msg('删除约束')}
                  </Button>
                </RowGrid>
                {term.expressions.map((row, i) => (
                  <RowGrid key={i} className="mb-2">
                    <Input placeholder={msg('标签键')} value={row.key} onChange={(e) => expression(i, { key: e.target.value })} />
                    <Select
                      value={row.operator}
                      options={['In', 'NotIn', 'Exists', 'DoesNotExist', ...(field === 'nodeAffinity' ? ['Gt', 'Lt'] : [])].map(
                        (value) => ({ value }),
                      )}
                      onChange={(operator) => expression(i, { operator })}
                    />
                    {!['Exists', 'DoesNotExist'].includes(row.operator) && (
                      <Input
                        value={row.value}
                        placeholder={msg('标签值，逗号分隔')}
                        onChange={(e) => expression(i, { value: e.target.value })}
                      />
                    )}
                    <Button
                      disabled={term.expressions.length === 1}
                      onClick={() => update({ expressions: term.expressions.filter((_, j) => i !== j) })}
                    >
                      {msg('删除条件')}
                    </Button>
                  </RowGrid>
                ))}
              </div>
            )
          })}
          <div className="col-span-full">
            <Button
              icon={<Plus size={14} />}
              onClick={() => patch({ [field]: [...pod[field], newAffinityTerm()] } as Partial<WorkloadPodForm>)}
            >
              {msg('添加')}
              {label}
            </Button>
          </div>
        </Fragment>
      ))}

      <GroupTitle>{msg('容忍（tolerations）')}</GroupTitle>
      <p className="col-span-full">
        {msg(
          '空键请使用 Exists，匹配指定效果的所有污点。NoSchedule 阻止新调度，NoExecute 还会驱逐已有 Pod。容忍仅允许调度，不保证选中节点。',
        )}
      </p>
      {pod.tolerations.map((toleration, index) => (
        <RowGrid className="col-span-full mb-2" key={`toleration-${index}`}>
          <Input
            id={'toleration-' + index}
            status={!toleration.key && toleration.operator !== 'Exists' ? 'error' : undefined}
            value={toleration.key}
            placeholder={msg('污点键（留空表示容忍全部）')}
            onChange={(event) =>
              patch({ tolerations: pod.tolerations.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
            }
          />
          <Select
            value={toleration.operator}
            options={[{ value: 'Equal' }, { value: 'Exists' }]}
            onChange={(operator) =>
              patch({
                tolerations: pod.tolerations.map((item, i) =>
                  i === index ? { ...item, operator: operator as TolerationForm['operator'] } : item,
                ),
              })
            }
          />
          <Input
            value={toleration.value}
            placeholder={msg('污点值')}
            disabled={toleration.operator === 'Exists'}
            onChange={(event) =>
              patch({ tolerations: pod.tolerations.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
            }
          />
          <Select
            value={toleration.effect}
            options={EFFECTS}
            onChange={(effect) =>
              patch({
                tolerations: pod.tolerations.map((item, i) =>
                  i === index ? { ...item, effect: effect as TolerationForm['effect'] } : item,
                ),
              })
            }
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label={msg('删除容忍')}
            onClick={() => patch({ tolerations: pod.tolerations.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ tolerations: [...pod.tolerations, newToleration()] })}>
          {msg('添加容忍')}
        </Button>
      </div>

      {!isJob && !isCronJob ? (
        <>
          <GroupTitle>{isDaemonSet ? msg('更新策略（DaemonSet）') : msg('更新策略')}</GroupTitle>
          {isDaemonSet || isStatefulSet ? (
            <>
              <Field label={msg('更新方式')}>
                <Select
                  value={pod.updateType}
                  options={[{ value: 'RollingUpdate' }, { value: 'OnDelete' }]}
                  onChange={(updateType) => patch({ updateType: updateType as WorkloadPodForm['updateType'] })}
                />
              </Field>
              {pod.updateType === 'OnDelete' ? (
                <p>{msg('需手动删除旧 Pod 后才会采用新模板。')}</p>
              ) : (
                isStatefulSet && (
                  <Field label={msg('滚动更新分区（仅更新编号大于等于该值的 Pod）')}>
                    <InputNumber
                      min={0}
                      precision={0}
                      value={pod.partition}
                      onChange={(partition) => patch({ partition: partition ?? 0 })}
                    />
                  </Field>
                )
              )}
            </>
          ) : (
            <>
              <Field label={msg('策略类型')}>
                <Select
                  value={pod.strategyType}
                  options={[{ value: 'RollingUpdate' }, { value: 'Recreate' }]}
                  onChange={(strategyType) => patch({ strategyType: strategyType as WorkloadPodForm['strategyType'] })}
                />
              </Field>
              {pod.strategyType === 'RollingUpdate' ? (
                <>
                  <Field label={msg('最大不可用（maxUnavailable）')}>
                    <Input
                      id="rolling"
                      value={pod.maxUnavailable}
                      placeholder="25%"
                      onChange={(event) => patch({ maxUnavailable: event.target.value })}
                    />
                  </Field>
                  <Field label={msg('最大超出（maxSurge）')}>
                    <Input value={pod.maxSurge} placeholder="25%" onChange={(event) => patch({ maxSurge: event.target.value })} />
                  </Field>
                </>
              ) : (
                <p>{msg('Recreate 先删除旧 Pod，可能导致服务中断。最大不可用和最大超出不会写入。')}</p>
              )}
            </>
          )}
        </>
      ) : null}

      {isJob || isCronJob ? (
        <>
          <GroupTitle>{msg('Job 参数')}</GroupTitle>
          <p className="col-span-full">
            {msg('并行度限制同时运行的 Pod。完成目标指定需要的成功次数。失败重试上限限制重试次数，与并行度无关。')}
          </p>
          {(
            [
              ['jobCompletions', msg('完成目标')],
              ['jobParallelism', msg('并行度')],
              ['jobActiveDeadlineSeconds', msg('执行时限（秒）')],
            ] as const
          ).map(([field, label]) => (
            <Field label={label} key={field}>
              <InputNumber
                min={field === 'jobParallelism' ? 0 : 1}
                precision={0}
                value={pod[field]}
                placeholder={msg('使用默认值')}
                onChange={(value) => patch({ [field]: value ?? undefined })}
              />
            </Field>
          ))}
          <Field label={msg('失败重试上限（backoffLimit）')}>
            <InputNumber min={0} value={pod.jobBackoffLimit ?? 6} onChange={(value) => patch({ jobBackoffLimit: Number(value ?? 0) })} />
          </Field>
        </>
      ) : null}

      {isCronJob ? (
        <>
          <GroupTitle>{msg('CronJob 策略')}</GroupTitle>
          <Field label={msg('并发策略（concurrencyPolicy）')}>
            <Select
              value={pod.cronConcurrencyPolicy}
              options={[{ value: 'Allow' }, { value: 'Forbid' }, { value: 'Replace' }]}
              onChange={(cronConcurrencyPolicy) =>
                patch({ cronConcurrencyPolicy: cronConcurrencyPolicy as WorkloadPodForm['cronConcurrencyPolicy'] })
              }
            />
          </Field>
          <Field label={msg('暂停调度（suspend）')}>
            <Switch checked={pod.cronSuspend ?? false} onChange={(cronSuspend) => patch({ cronSuspend })} />
          </Field>
          <Field label={msg('保留成功历史数')}>
            <InputNumber
              min={0}
              value={pod.cronSuccessfulHistoryLimit ?? 3}
              onChange={(value) => patch({ cronSuccessfulHistoryLimit: Number(value ?? 0) })}
            />
          </Field>
          <Field label={msg('保留失败历史数')}>
            <InputNumber
              min={0}
              value={pod.cronFailedHistoryLimit ?? 1}
              onChange={(value) => patch({ cronFailedHistoryLimit: Number(value ?? 0) })}
            />
          </Field>
        </>
      ) : null}
    </FieldGrid>
  )
}
