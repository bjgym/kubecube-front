import { Button, Divider, Input, InputNumber, Select, Switch, Typography } from 'antd'
import { Minus, Plus } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { Field, FieldGrid, RowGrid } from '@/shell/components/primitives.tsx'
import type { AffinityTermForm, PodVolumeForm, TolerationForm, VolumeClaimTemplateForm, WorkloadPodForm } from '@/domain/workload'
import { newAffinityTerm } from '@/domain/workload'

const VOLUME_TYPES: Array<{ value: PodVolumeForm['type']; label: string }> = [
  { value: 'persistentVolumeClaim', label: '已有 PVC' },
  { value: 'configMap', label: 'ConfigMap' },
  { value: 'secret', label: 'Secret' },
  { value: 'emptyDir', label: 'emptyDir 临时卷' },
  { value: 'hostPath', label: 'hostPath 主机路径' },
  { value: 'other', label: '其他（保持原有定义）' },
]

const HOST_PATH_TYPES = ['', 'DirectoryOrCreate', 'Directory', 'FileOrCreate', 'File', 'Socket', 'CharDevice', 'BlockDevice']

const EFFECTS: Array<{ value: TolerationForm['effect']; label: string }> = [
  { value: '', label: '全部' },
  { value: 'NoSchedule', label: 'NoSchedule' },
  { value: 'PreferNoSchedule', label: 'PreferNoSchedule' },
  { value: 'NoExecute', label: 'NoExecute' },
]

function GroupTitle({ children }: { children: ReactNode }) {
  return (
    <div className="col-span-full mt-4 mb-2">
      <Typography.Text strong>{children}</Typography.Text>
      <Divider className="!my-1" size="small" />
    </div>
  )
}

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
  pod,
  onChange,
  configKey,
}: {
  pod: WorkloadPodForm
  onChange: (next: WorkloadPodForm) => void
  configKey: string
}) {
  const patch = (next: Partial<WorkloadPodForm>) => onChange({ ...pod, ...next })
  const isStatefulSet = configKey === 'statefulsets'
  const isDaemonSet = configKey === 'daemonsets'
  const isJob = configKey === 'jobs'
  const isCronJob = configKey === 'cronjobs'

  return (
    <FieldGrid>
      <GroupTitle>存储卷</GroupTitle>
      {pod.volumes.map((volume, index) => (
        <Fragment key={`volume-${index}`}>
          <RowGrid className="col-span-full mb-2">
            <Input
              value={volume.name}
              placeholder="卷名称"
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
                已有定义会被原样保留
              </Typography.Text>
            ) : (
              <Input
                value={volume.source}
                placeholder={
                  volume.type === 'persistentVolumeClaim'
                    ? 'PVC 名称'
                    : volume.type === 'hostPath'
                      ? '/var/log'
                      : volume.type === 'emptyDir'
                        ? '可选：内存介质填 Memory'
                        : 'ConfigMap / Secret 名称'
                }
                onChange={(event) =>
                  patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, source: event.target.value } : item)) })
                }
              />
            )}
            {volume.type === 'emptyDir' ? (
              <Input
                value={volume.sizeLimit}
                placeholder="容量上限，例如 1Gi（可选）"
                onChange={(event) =>
                  patch({ volumes: pod.volumes.map((item, i) => (i === index ? { ...item, sizeLimit: event.target.value } : item)) })
                }
              />
            ) : null}
            {volume.type === 'hostPath' ? (
              <Select
                value={volume.hostPathType || ''}
                options={HOST_PATH_TYPES.map((value) => ({ value, label: value || '默认（不填）' }))}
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
                可选
              </label>
            ) : null}
            <Button
              type="text"
              danger
              icon={<Minus size={14} />}
              aria-label="删除存储卷"
              onClick={() => patch({ volumes: pod.volumes.filter((_item, i) => i !== index) })}
            />
          </RowGrid>
        </Fragment>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ volumes: [...pod.volumes, newVolume(pod.volumes.length + 1)] })}>
          添加存储卷
        </Button>
      </div>

      {isStatefulSet ? (
        <>
          <GroupTitle>存储卷模板（StatefulSet）</GroupTitle>
          {pod.volumeClaimTemplates.map((claim, index) => (
            <RowGrid className="col-span-full mb-2" key={`claim-${index}`}>
              <Input
                value={claim.name}
                placeholder="模板名称"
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
                placeholder="StorageClass（可选）"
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
                placeholder="容量，例如 10Gi"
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
                aria-label="删除存储卷模板"
                onClick={() => patch({ volumeClaimTemplates: pod.volumeClaimTemplates.filter((_item, i) => i !== index) })}
              />
            </RowGrid>
          ))}
          <div className="col-span-full">
            <Button
              icon={<Plus size={14} />}
              onClick={() => patch({ volumeClaimTemplates: [...pod.volumeClaimTemplates, newClaim(pod.volumeClaimTemplates.length + 1)] })}
            >
              添加存储卷模板
            </Button>
          </div>
        </>
      ) : null}

      <GroupTitle>拉取与网络</GroupTitle>
      <Field label="镜像拉取凭据（imagePullSecrets）">
        <Select
          mode="tags"
          value={pod.imagePullSecrets}
          placeholder="输入 Secret 名称后回车"
          onChange={(imagePullSecrets) => patch({ imagePullSecrets: imagePullSecrets.map(String) })}
        />
      </Field>
      <Field label="使用主机网络（hostNetwork）">
        <div className="flex items-center gap-2">
          <Switch checked={pod.hostNetwork} onChange={(hostNetwork) => patch({ hostNetwork })} />
          <Typography.Text type="secondary" className="text-xs">
            {pod.hostNetwork ? 'Pod 与宿主共享网络命名空间' : '使用集群网络'}
          </Typography.Text>
        </div>
      </Field>

      <GroupTitle>调度</GroupTitle>
      <GroupTitle>节点选择器（nodeSelector）</GroupTitle>
      {pod.nodeSelector.map((row, index) => (
        <RowGrid className="col-span-full mb-2" key={`selector-${index}`}>
          <Input
            value={row.key}
            placeholder="标签键，例如 kubernetes.io/os"
            onChange={(event) =>
              patch({ nodeSelector: pod.nodeSelector.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
            }
          />
          <Input
            value={row.value}
            placeholder="标签值，例如 linux"
            onChange={(event) =>
              patch({ nodeSelector: pod.nodeSelector.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
            }
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label="删除节点选择器"
            onClick={() => patch({ nodeSelector: pod.nodeSelector.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ nodeSelector: [...pod.nodeSelector, { key: '', value: '' }] })}>
          添加节点选择器
        </Button>
      </div>

      {(
        [
          ['nodeAffinity', '节点亲和性'],
          ['podAffinity', 'Pod 亲和性'],
          ['podAntiAffinity', 'Pod 反亲和性'],
        ] as const
      ).map(([field, label]) => (
        <Fragment key={`affinity-${field}`}>
          <GroupTitle>{label}</GroupTitle>
          {pod[field].map((term: AffinityTermForm, index: number) => (
            <RowGrid className="col-span-full mb-2" key={`${field}-${index}`}>
              <Input
                value={term.topologyKey}
                placeholder="拓扑键，例如 kubernetes.io/hostname"
                onChange={(event) =>
                  patch({
                    [field]: pod[field].map((item, i) => (i === index ? { ...item, topologyKey: event.target.value } : item)),
                  } as Partial<WorkloadPodForm>)
                }
              />
              {field !== 'nodeAffinity' ? (
                <Input
                  value={term.namespace}
                  placeholder="命名空间（可选）"
                  onChange={(event) =>
                    patch({
                      [field]: pod[field].map((item, i) => (i === index ? { ...item, namespace: event.target.value } : item)),
                    } as Partial<WorkloadPodForm>)
                  }
                />
              ) : null}
              <Button
                type="text"
                danger
                icon={<Minus size={14} />}
                aria-label={`删除${label}`}
                onClick={() => patch({ [field]: pod[field].filter((_item, i) => i !== index) } as Partial<WorkloadPodForm>)}
              />
            </RowGrid>
          ))}
          <div className="col-span-full">
            <Button
              icon={<Plus size={14} />}
              onClick={() => patch({ [field]: [...pod[field], newAffinityTerm()] } as Partial<WorkloadPodForm>)}
            >
              添加{label}
            </Button>
          </div>
        </Fragment>
      ))}

      <GroupTitle>容忍（tolerations）</GroupTitle>
      {pod.tolerations.map((toleration, index) => (
        <RowGrid className="col-span-full mb-2" key={`toleration-${index}`}>
          <Input
            value={toleration.key}
            placeholder="污点键（留空表示容忍全部）"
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
            placeholder="污点值"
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
            aria-label="删除容忍"
            onClick={() => patch({ tolerations: pod.tolerations.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <div className="col-span-full">
        <Button icon={<Plus size={14} />} onClick={() => patch({ tolerations: [...pod.tolerations, newToleration()] })}>
          添加容忍
        </Button>
      </div>

      {!isJob && !isCronJob ? (
        <>
          <GroupTitle>{isDaemonSet ? '更新策略（DaemonSet）' : '更新策略'}</GroupTitle>
          {isDaemonSet ? (
            <Field label="更新方式">
              <Select
                value={pod.updateType}
                options={[{ value: 'RollingUpdate' }, { value: 'OnDelete' }]}
                onChange={(updateType) => patch({ updateType: updateType as WorkloadPodForm['updateType'] })}
              />
            </Field>
          ) : (
            <>
              <Field label="策略类型">
                <Select
                  value={pod.strategyType}
                  options={[{ value: 'RollingUpdate' }, { value: 'Recreate' }]}
                  onChange={(strategyType) => patch({ strategyType: strategyType as WorkloadPodForm['strategyType'] })}
                />
              </Field>
              {pod.strategyType === 'RollingUpdate' ? (
                <>
                  <Field label="最大不可用（maxUnavailable）">
                    <Input
                      value={pod.maxUnavailable}
                      placeholder="25%"
                      onChange={(event) => patch({ maxUnavailable: event.target.value })}
                    />
                  </Field>
                  <Field label="最大超出（maxSurge）">
                    <Input value={pod.maxSurge} placeholder="25%" onChange={(event) => patch({ maxSurge: event.target.value })} />
                  </Field>
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {isJob ? (
        <>
          <GroupTitle>Job 参数</GroupTitle>
          <Field label="失败重试上限（backoffLimit）">
            <InputNumber min={0} value={pod.jobBackoffLimit ?? 6} onChange={(value) => patch({ jobBackoffLimit: Number(value ?? 0) })} />
          </Field>
          <Field label="并发策略">
            <Typography.Text type="secondary">Job 不会被调度器重复触发，此项仅 CronJob 使用。</Typography.Text>
          </Field>
        </>
      ) : null}

      {isCronJob ? (
        <>
          <GroupTitle>CronJob 策略</GroupTitle>
          <Field label="并发策略（concurrencyPolicy）">
            <Select
              value={pod.cronConcurrencyPolicy}
              options={[{ value: 'Allow' }, { value: 'Forbid' }, { value: 'Replace' }]}
              onChange={(cronConcurrencyPolicy) =>
                patch({ cronConcurrencyPolicy: cronConcurrencyPolicy as WorkloadPodForm['cronConcurrencyPolicy'] })
              }
            />
          </Field>
          <Field label="暂停调度（suspend）">
            <Switch checked={pod.cronSuspend ?? false} onChange={(cronSuspend) => patch({ cronSuspend })} />
          </Field>
          <Field label="保留成功历史数">
            <InputNumber
              min={0}
              value={pod.cronSuccessfulHistoryLimit ?? 3}
              onChange={(value) => patch({ cronSuccessfulHistoryLimit: Number(value ?? 0) })}
            />
          </Field>
          <Field label="保留失败历史数">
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
