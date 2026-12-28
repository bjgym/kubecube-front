import { useMutation } from '@tanstack/react-query'
import { Alert, Button, Empty, Form, Input, Modal, Popconfirm, Select, Switch, Tag } from 'antd'
import { useState } from 'react'
import { agentSearchWith } from '@/domain/agent-navigation'
import { agentGroupDetailPath } from '../../agent/paths'
import { errorMessage } from '../domain/helpers'
import {
  channelLabel,
  tierLabel,
  type EnvironmentSpec,
  type ReleaseLinks,
  type ReleaseScope,
  type ReleaseTarget,
  type TargetBinding,
} from '../domain/releases'
import { TargetDiscovery, resourceGroups, type Discovery } from './TargetDiscovery'

const required = [{ required: true, message: '请填写此项' }]
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ label, value }))

export function GroupLink({ target, navigate, query }: ReleaseLinks & { target: ReleaseTarget }) {
  const search = agentSearchWith(query, { cluster: target.cluster })
  return (
    <Button type="link" size="small" onClick={() => navigate(agentGroupDetailPath(target.namespace, target.resource_group_name, search))}>
      {target.resource_group_name}
    </Button>
  )
}

function NewEnvironment({ context, id, envs, refresh }: ReleaseScope) {
  const [form] = Form.useForm<EnvironmentSpec>()
  const [open, setOpen] = useState(false)
  const tier = Form.useWatch('tier', form)
  const create = useMutation({
    mutationFn: (data: EnvironmentSpec) => context.api.createLogicalEnvironment(id, data),
    onSuccess: () => {
      setOpen(false)
      refresh()
    },
  })
  return (
    <>
      <Button
        onClick={() => {
          create.reset()
          setOpen(true)
        }}
      >
        新建逻辑环境
      </Button>
      <Modal
        open={open}
        title="新建逻辑环境"
        afterClose={() => form.resetFields()}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
      >
        <Form form={form} layout="vertical" initialValues={{ required_gates: ['L1', 'L2'] }} onFinish={(value) => create.mutate(value)}>
          <Form.Item label="名称" name="name" rules={required}>
            <Input />
          </Form.Item>
          <Form.Item label="环境层级" name="tier" rules={required}>
            <Select options={options(tierLabel)} />
          </Form.Item>
          <Form.Item
            label="前置环境"
            name="predecessor_ids"
            rules={[{ required: tier === 'prod', type: 'array', min: 1, message: '生产环境需要前置环境' }]}
          >
            <Select mode="multiple" options={envs.map((e) => ({ value: e.id, label: e.name }))} />
          </Form.Item>
          <Form.Item label="要求门禁" name="required_gates">
            <Select mode="multiple" options={options({ L1: 'L1 工作负载', L2: 'L2 服务检查', L3: 'L3 业务指标' })} />
          </Form.Item>
          <Form.List name="windows">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name }) => (
                  <div className="flex flex-wrap items-center gap-2" key={key}>
                    <Form.Item name={[name, 'time_zone']} className="min-w-32 flex-1" label="时区" rules={required}>
                      <Input />
                    </Form.Item>
                    <Form.Item name={[name, 'start']} label="开始" rules={required}>
                      <Input type="time" />
                    </Form.Item>
                    <Form.Item name={[name, 'end']} label="结束" rules={required}>
                      <Input type="time" />
                    </Form.Item>
                    <Form.Item name={[name, 'frozen']} label="冻结" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Button size="small" onClick={() => remove(name)}>
                      移除
                    </Button>
                  </div>
                ))}
                <Button onClick={() => add({ time_zone: 'Asia/Shanghai' })}>添加每日窗口</Button>
              </>
            )}
          </Form.List>
        </Form>
        {create.error ? <Alert className="mt-2" type="error" showIcon title={errorMessage(create.error)} /> : null}
      </Modal>
    </>
  )
}

function NewTarget(props: ReleaseScope & ReleaseLinks) {
  const [draft, setDraft] = useState<'manual' | 'discover' | Discovery>()
  return (
    <>
      <Button type="primary" disabled={!props.envs.length} onClick={() => setDraft('manual')}>
        绑定目标
      </Button>
      <Button disabled={!props.envs.length || !props.context.scope.cluster} onClick={() => setDraft('discover')}>
        从资源组导入
      </Button>
      {draft === 'discover' ? (
        <TargetDiscovery {...props} onSelect={setDraft} close={() => setDraft(undefined)} />
      ) : draft ? (
        <TargetDialog {...props} source={draft === 'manual' ? undefined : draft} close={() => setDraft(undefined)} />
      ) : null}
    </>
  )
}

function TargetDialog({ context, id, envs, targets, refresh, source, close }: ReleaseScope & { source?: Discovery; close: () => void }) {
  const [form] = Form.useForm<TargetBinding>()
  const channel = Form.useWatch('channel', form)
  const observe = Form.useWatch('observe_only', form)
  const environment = Form.useWatch('environment_id', form)
  const anchorOptions = targets
    .filter((t) => t.environment_id === environment)
    .map((t) => ({ value: t.id, label: t.resource_group_name + ' · ' + t.id }))
  const bind = useMutation({
    mutationFn: (data: TargetBinding) => {
      if (!data.namespace || !data.cluster || [data.namespace, data.cluster].includes('__all__')) throw new Error('请指定单个集群和空间')
      if (Boolean(data.schema) !== Boolean(data.database_id) || (data.anchor_target_id && !data.database_id))
        throw new Error('请同时填写数据库 ID 和 Schema')
      const value = { ...data, ...source, imported: Boolean(source || data.channel === 'helm' || data.imported) }
      if (value.channel === 'helm') delete value.resources
      else {
        if (!data.resources?.length) throw new Error('请添加至少一条资源')
        value.resources = data.resources.map((r, i) => ({
          ...(source?.resources?.[i] ?? { name: r.name, kind: r.kind, version: 'v1', group: resourceGroups[r.kind] }),
          component_name: r.component_name.trim(),
        }))
      }
      return context.api.bindReleaseTarget(id, value)
    },
    onSuccess: () => {
      close()
      refresh()
    },
  })
  return (
    <Modal title="绑定目标" open width={740} onOk={() => form.submit()} confirmLoading={bind.isPending} onCancel={close}>
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        onFinish={(value) => bind.mutate(value)}
        initialValues={{ observe_only: true, channel: 'native_k8s', imported: Boolean(source), ...source }}
        disabled={bind.isPending}
      >
        {source ? (
          <Alert
            className="mb-3"
            type="info"
            showIcon
            title="已固定所选资源组身份，绑定时由服务端复核。"
            description={
              source.channel === 'helm'
                ? `Helm 修订 ${source.helm_revision} · UID ${source.helm_revision_uid}`
                : '请逐项填写应用蓝图中的组件名称。成员 UID 以服务端核对结果为准。'
            }
          />
        ) : null}
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Form.Item name="environment_id" label="逻辑环境" rules={required}>
            <Select
              options={envs.map((e) => ({ value: e.id, label: e.name + ' · ' + tierLabel[e.tier] }))}
              onChange={() => form.resetFields(['anchor_target_id', 'cron_anchor_target_id'])}
            />
          </Form.Item>
          <Form.Item name="channel" label="发布通道" rules={required}>
            <Select options={options(channelLabel)} disabled={Boolean(source) || bind.isPending} />
          </Form.Item>
          {Object.entries({
            cluster: '集群',
            namespace: '命名空间',
            resource_group_name: '资源组名称',
            resource_group_uid: '资源组 UID',
          }).map(([name, label]) => (
            <Form.Item name={name} label={label} key={name} rules={required}>
              <Input readOnly={Boolean(source)} />
            </Form.Item>
          ))}
          {!source ? (
            <>
              <Form.Item name="cluster_uid" label="物理集群 UID">
                <Input placeholder="留空由服务端核对" />
              </Form.Item>
              <Form.Item name="registration_uid" label="集群注册 UID">
                <Input placeholder="留空由服务端核对" />
              </Form.Item>
            </>
          ) : null}
          <Form.Item name="architecture" label="目标架构" rules={required}>
            <Select options={options({ amd64: 'linux/amd64', arm64: 'linux/arm64' })} />
          </Form.Item>
          <Form.Item name="observe_only" label="只观察" valuePropName="checked" extra="开启后无法发布。需要发布时，请关闭后再绑定。">
            <Switch />
          </Form.Item>
        </div>
        {channel === 'helm' ? (
          <>
            <Alert className="mb-2" type="info" showIcon title="仅可接管已存在的 Helm 发布，资源清单和修订由服务端核对。" />
            <Form.Item name="helm_release" label="Helm Release" rules={required}>
              <Input readOnly={Boolean(source)} />
            </Form.Item>
            <Form.Item name="chart_ref" label="Chart 引用" rules={[{ required: !observe }]}>
              <Input />
            </Form.Item>
            <Form.Item name="chart_sha256" label="Chart SHA-256" rules={[{ required: !observe, pattern: /^[0-9a-f]{64}$/ }]}>
              <Input />
            </Form.Item>
          </>
        ) : (
          <>
            <Form.Item name="imported" label="接管已有资源" valuePropName="checked">
              <Switch disabled={Boolean(source) || bind.isPending} />
            </Form.Item>
            <Form.List name="resources">
              {(fields, { add, remove }) => (
                <>
                  {fields.map(({ key, name }) => (
                    <div className="flex flex-wrap items-center gap-2" key={key}>
                      <Form.Item className="min-w-24 flex-1" name={[name, 'component_name']} label="组件名称" rules={required}>
                        <Input />
                      </Form.Item>
                      <Form.Item className="min-w-36" name={[name, 'kind']} label="类型" rules={required}>
                        <Select
                          disabled={Boolean(source) || bind.isPending}
                          options={Object.keys(resourceGroups).map((value) => ({ value, label: value }))}
                        />
                      </Form.Item>
                      <Form.Item className="min-w-24 flex-1" name={[name, 'name']} label="资源名称" rules={required}>
                        <Input readOnly={Boolean(source)} />
                      </Form.Item>
                      {!source ? <Button onClick={() => remove(name)}>移除</Button> : null}
                    </div>
                  ))}
                  {!source ? <Button onClick={() => add()}>添加资源</Button> : null}
                </>
              )}
            </Form.List>
          </>
        )}
        <details className="my-3">
          <summary className="mb-2 cursor-pointer">镜像拉取、共享库与调度锚点</summary>
          <Form.Item name="pull_secret" label="镜像拉取 Secret 名称">
            <Input />
          </Form.Item>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Form.Item name="database_id" label="数据库 ID">
              <Input />
            </Form.Item>
            <Form.Item name="schema" label="Schema">
              <Input />
            </Form.Item>
            <Form.Item name="anchor_target_id" label="迁移锚点">
              <Select options={anchorOptions} allowClear placeholder="当前目标" />
            </Form.Item>
            <Form.Item name="cron_anchor_target_id" label="定时任务锚点">
              <Select options={anchorOptions} allowClear placeholder="沿用迁移锚点或当前目标" />
            </Form.Item>
          </div>
        </details>
      </Form>
      {bind.error ? <Alert type="error" title={errorMessage(bind.error)} showIcon /> : null}
    </Modal>
  )
}

function UnbindTarget({ target, targets, id, context, refresh }: ReleaseScope & { target: ReleaseTarget }) {
  const unbind = useMutation({
    mutationFn: () => context.api.unbindReleaseTarget(id, target.id),
    onSettled: refresh,
  })
  const dependent = targets.find(
    (other) => other.id !== target.id && (other.anchor_target_id === target.id || other.cron_anchor_target_id === target.id),
  )
  if (target.active_execution_id) return <span>执行 {target.active_execution_id} 尚未结束，完成或对账后才能解绑。</span>
  if (dependent) return <span>目标 {dependent.id} 仍依赖此锚点，请先解除依赖。</span>
  return (
    <div>
      <Popconfirm
        title="解除交付绑定？"
        description={
          <div className="max-w-xs break-all">
            {target.cluster}/{target.namespace} · {target.resource_group_name} · {target.id}
            <p>仅解除当前应用的交付关联。保留线上资源、资源组、Helm 发布和历史记录。</p>
          </div>
        }
        okText="确认解绑"
        onConfirm={() => unbind.mutate()}
      >
        <Button size="small" danger disabled={unbind.isSuccess} loading={unbind.isPending}>
          解除绑定
        </Button>
      </Popconfirm>
      {unbind.error ? <Alert className="mt-2" type="error" showIcon title={errorMessage(unbind.error)} /> : null}
    </div>
  )
}

const blockerLabels: Record<string, string> = {
  cluster_unavailable: '集群不可用或不可写',
  helm_handoff_required: '需要先在资源组完成 Helm 交接',
  external_controller: '由外部控制器管理',
  controlled: '存在上级控制器',
  unresolved_image: '无法确认镜像摘要',
}

export function ReleaseTopology(props: ReleaseScope & ReleaseLinks & { canManage: boolean }) {
  const { canManage, envs, targets } = props
  return (
    <>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <NewEnvironment {...props} />
          <NewTarget {...props} />
        </div>
      ) : null}
      {!envs.length ? (
        <Empty description="暂无逻辑环境" />
      ) : (
        envs.map((env) => {
          const rows = targets.filter((t) => t.environment_id === env.id)
          return (
            <section className="grid min-w-0 gap-2 border-b pb-4" key={env.id}>
              <div>
                <Tag>{tierLabel[env.tier]}</Tag> <strong>{env.name}</strong> · 修订 {env.revision}
              </div>
              <div className="text-xs text-ink-sub">
                前置环境 {env.predecessor_ids?.map((id) => envs.find((e) => e.id === id)?.name || id).join('、') || '无'} · 门禁{' '}
                {env.required_gates?.join('、') || '默认'}
              </div>
              {env.windows?.map((w, i) => (
                <div key={i}>
                  {w.frozen ? '冻结' : '开放'} {w.weekdays?.length ? '星期 ' + w.weekdays.join('、') : '每日'} {w.start}–{w.end}{' '}
                  {w.time_zone}
                </div>
              ))}
              {!rows.length ? (
                <div className="text-ink-sub">尚未绑定目标</div>
              ) : (
                rows.map((t) => (
                  <div className="grid gap-1 break-all" key={t.id}>
                    <div>
                      <strong>
                        {t.cluster}/{t.namespace}
                      </strong>{' '}
                      <GroupLink {...props} target={t} /> <Tag>{channelLabel[t.channel]}</Tag>
                      <Tag>{t.observe_only ? '只观察' : t.active_execution_id ? '执行中' : '已绑定'}</Tag>
                      {t.blockers
                        ?.map((item) =>
                          item
                            .split(':')
                            .map((part) => blockerLabels[part] ?? part)
                            .join(' · '),
                        )
                        .join('、')}
                    </div>
                    <div className="text-xs">
                      目标 {t.id} · {t.os}/{t.architecture} · 稳定版本 {t.stable_version_id || '未记录'}
                    </div>
                    <div className="text-xs text-ink-sub">
                      组 UID {t.resource_group_uid} · 物理 UID {t.cluster_uid} · 注册 UID {t.registration_uid}
                    </div>
                    <div className="text-xs text-ink-sub">
                      最近对账 {t.last_reconciled_at || '未记录'}
                      {t.anchor_target_id ? ' · 迁移锚点 ' + t.anchor_target_id : null}
                      {t.cron_anchor_target_id ? ' · 调度锚点 ' + t.cron_anchor_target_id : null}
                    </div>
                    {t.imported && !t.stable_version_id ? <div>存量基线 · 无平台构建来源证明</div> : null}
                    {t.resources?.length ? (
                      <details className="text-xs">
                        <summary className="cursor-pointer">已核对资源（{t.resources.length}）</summary>
                        {t.resources.map((r) => (
                          <div key={r.kind + '/' + r.name} className="mt-1">
                            {r.kind}/{r.name} · {r.component_name || '未映射组件'} · UID {r.uid || '尚未创建'}
                            {r.hpa_managed ? ' · HPA 管理副本' : null}
                            {r.image_digest ? <div>镜像摘要 {r.image_digest}</div> : null}
                          </div>
                        ))}
                      </details>
                    ) : null}
                    {t.helm_release ? (
                      <div>
                        Helm {t.helm_release} · 修订 {t.helm_revision} · UID {t.helm_revision_uid || '未记录'} · Chart {t.chart_ref}{' '}
                        {t.chart_sha256}
                      </div>
                    ) : null}
                    {canManage ? <UnbindTarget key={t.revision} {...props} target={t} /> : null}
                  </div>
                ))
              )}
            </section>
          )
        })
      )}
    </>
  )
}
