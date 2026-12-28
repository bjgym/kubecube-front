import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Form, InputNumber, Modal, Popconfirm, Select, Tag, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { agentTabPath } from '../../agent/paths'
import { errorMessage } from '../domain/helpers'
import {
  channelLabel,
  executionAllowed,
  sessionEntries,
  tierLabel,
  validateWaves,
  visibleTargets,
  type ApprovalSessions,
  type PlanRequest,
  type ReleaseLinks,
  type ReleasePermissions,
  type ReleasePlan,
  type ReleaseScope,
} from '../domain/releases'
import { ExecuteRecovery } from './ReleaseRecovery'
import { GroupLink } from './ReleaseTopology'

const required = [{ required: true, message: '请选择' }]
type PlanForm = Omit<PlanRequest, 'expires_at'> & { minutes: number }

export function CreatePlan({ context, id, envs, targets, onCreated }: ReleaseScope & { onCreated: (plan: ReleasePlan) => void }) {
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm<PlanForm>()
  const envID = Form.useWatch('environment_id', form)
  const versions = useQuery({
    queryKey: ['agentenv', 'baseline', 'versions', context.scope.tenant, context.scope.project, context.currentUser, id],
    queryFn: ({ signal }) => context.api.applicationVersions(id, { signal }),
    enabled: open,
    retry: false,
  })
  const plan = useMutation({
    mutationFn: ({ minutes, environment_id, version_id, min_healthy_targets, waves }: PlanForm) =>
      context.api.planRelease(id, {
        environment_id,
        version_id,
        min_healthy_targets,
        waves: validateWaves(waves, targets, environment_id),
        expires_at: new Date(Date.now() + minutes * 60000).toISOString(),
      }),
    onSuccess: (row) => {
      setOpen(false)
      onCreated(row)
    },
  })
  const choices = targets
    .filter((t) => t.environment_id === envID)
    .map((t) => ({
      value: t.id,
      disabled: Boolean(t.observe_only || t.active_execution_id || t.blockers?.length),
      label: `${t.cluster}/${t.namespace} · ${t.resource_group_name} · ${t.id}`,
    }))
  return (
    <>
      <Button
        type="primary"
        onClick={() => {
          plan.reset()
          setOpen(true)
        }}
      >
        新建发布计划
      </Button>
      <Modal
        open={open}
        afterClose={() => form.resetFields()}
        title="新建发布计划"
        width={720}
        confirmLoading={plan.isPending}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        okText="生成计划"
        okButtonProps={{ disabled: Boolean(versions.error) || plan.isPending }}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(value) => plan.mutate(value)}
          initialValues={{ minutes: 60, min_healthy_targets: 0, waves: [{ targets: [], max_parallel: 1 }] }}
          disabled={plan.isPending}
        >
          <Form.Item name="version_id" label="候选版本" rules={required}>
            <Select
              loading={versions.isLoading}
              placeholder="选择可晋级的封存版本"
              options={versions.data?.items?.map((v) => ({
                value: v.id,
                label: `V${v.version_no} · ${v.id}${v.preview_only ? ' · 仅预览' : ''}`,
                disabled: v.preview_only,
              }))}
            />
          </Form.Item>
          <div className="grid gap-3 sm:grid-cols-2">
            <Form.Item name="environment_id" label="逻辑环境" rules={required}>
              <Select
                options={envs.map((e) => ({ label: e.name + ' · ' + tierLabel[e.tier], value: e.id }))}
                onChange={() => form.resetFields(['waves'])}
              />
            </Form.Item>
            <Form.Item name="minutes" label="有效时长（分钟）" rules={[{ required: true, type: 'integer', min: 1 }]}>
              <InputNumber min={1} precision={0} />
            </Form.Item>
          </div>
          <Form.Item
            name="min_healthy_targets"
            label="最少健康目标数"
            extra="每批派发前，排除本批目标后，其余目标中仍须健康的数量。按目标计数，填 0 关闭。"
            rules={[{ required: true, type: 'integer', min: 0, max: 128, message: '请填写 0 至 128 的整数' }]}
          >
            <InputNumber min={0} max={128} precision={0} />
          </Form.Item>
          <p className="mb-3 text-xs text-ink-sub">请逐波选择具体目标。只观察、被阻塞或正在执行的目标不可选。生成计划只执行预检。</p>
          <Form.List name="waves">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name }) => (
                  <div key={key} className="flex flex-wrap items-center gap-3">
                    <Form.Item
                      className="min-w-0 flex-1"
                      name={[name, 'targets']}
                      label={`第 ${name + 1} 波目标`}
                      rules={[{ type: 'array', required: true, min: 1, message: '至少选择一个具体目标' }]}
                    >
                      <Select disabled={!envID || plan.isPending} mode="multiple" options={choices} placeholder="选择目标" />
                    </Form.Item>
                    <Form.Item
                      name={[name, 'max_parallel']}
                      label="最大并发"
                      rules={[{ type: 'integer', required: true, min: 1, max: 32 }]}
                    >
                      <InputNumber min={1} max={32} precision={0} />
                    </Form.Item>
                    <Button danger type="link" disabled={fields.length === 1 || plan.isPending} onClick={() => remove(name)}>
                      删除波次
                    </Button>
                  </div>
                ))}
                <Button onClick={() => add({ targets: [], max_parallel: 1 })}>添加波次</Button>
              </>
            )}
          </Form.List>
        </Form>
        {versions.error || plan.error ? (
          <Alert className="mt-3" showIcon type="error" title={errorMessage(versions.error || plan.error)} />
        ) : null}
      </Modal>
    </>
  )
}

type Details = ReleaseScope & ReleaseLinks & { plan: ReleasePlan; permissions: ReleasePermissions; onExecute: (id: string) => void }
function ApprovalForm({ context, plan, refresh }: Details) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const targets = plan.payload.targets.filter((t) => !plan.approvals?.[t.target_id])
  if (!targets.length) return null
  return (
    <details
      className="min-w-0"
      onToggle={(e) => {
        if (!e.currentTarget.open) e.currentTarget.querySelector('form')?.reset()
      }}
    >
      <summary className="cursor-pointer font-medium">提交审批 · {targets.length} 个目标尚未提审</summary>
      <p className="my-3 text-xs text-ink-sub">填写本人在各目标命名空间内的沙箱会话。令牌仅随本次请求提交，提交时清空。</p>
      <form
        autoComplete="off"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault()
          if (pending) return
          setPending(true)
          setFailed(false)
          let sessions: ApprovalSessions | undefined
          try {
            sessions = sessionEntries(e.currentTarget, targets)
            await context.api.submitReleaseApproval(plan.id, plan.digest, sessions)
          } catch {
            setFailed(true)
          } finally {
            if (sessions) for (const entry of Object.values(sessions)) entry.token = ''
            setPending(false)
            refresh()
          }
        }}
      >
        {targets.map((t, i) => (
          <fieldset key={t.target_id} className="my-3 grid gap-2 sm:grid-cols-3" disabled={pending}>
            <legend className="mb-1 text-xs">
              {t.cluster}/{t.namespace} · {t.group_name}
            </legend>
            {['会话名称', '会话 UID', '会话令牌'].map((label, j) => (
              <label key={label} className="grid min-w-0 gap-1 text-xs">
                {label}
                <input
                  className="min-w-0 rounded-md border border-current bg-transparent px-2 py-2"
                  name={['name', 'uid', 'token'][j] + i}
                  required
                  type={j === 2 ? 'password' : 'text'}
                  autoComplete={j === 2 ? 'new-password' : 'off'}
                />
              </label>
            ))}
          </fieldset>
        ))}
        {failed ? <Alert className="mb-2" type="error" showIcon title="提审未完成，请刷新后核对已绑定的变更单，只重试剩余目标。" /> : null}
        <Button htmlType="submit" loading={pending}>
          提交审批
        </Button>
      </form>
    </details>
  )
}

export function PlanDetails(props: Details) {
  const { context, permissions, targets, envs, plan, navigate, query, onExecute } = props
  const { payload } = plan
  const visible = visibleTargets(plan, targets)
  const partial = visible.length !== plan.target_ids.length
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const expired = Date.parse(payload.request.expires_at) <= now
  const execute = useMutation({
    mutationFn: () => context.api.executeRelease(plan.id, plan.digest, 'console-' + plan.digest),
    onSuccess: (run) => onExecute(run.id),
  })
  const rollback = payload.request.rollback
  const ready = executionAllowed(plan, visible, now)
  return (
    <div className="grid min-w-0 gap-3">
      {rollback ? (
        <Alert
          type="warning"
          showIcon
          title={`单目标回退计划 · 原发布 ${rollback.release_id}`}
          description={
            <div className="break-all">
              原因 {rollback.reason}
              <div>基线计划摘要 {rollback.baseline_digest}</div>
            </div>
          }
        />
      ) : null}
      <Descriptions size="small" bordered column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}>
        <Descriptions.Item label="逻辑环境">
          {envs.find((e) => e.id === plan.environment_id)?.name || plan.environment_id} · {tierLabel[payload.tier]}
        </Descriptions.Item>
        <Descriptions.Item label="候选版本">{plan.version_id}</Descriptions.Item>
        <Descriptions.Item label="计划创建人">{plan.created_by}</Descriptions.Item>
        <Descriptions.Item label="有效期至">
          {payload.request.expires_at} {expired ? <Tag color="warning">已过期</Tag> : null}
        </Descriptions.Item>
        <Descriptions.Item label="计划摘要" span={2}>
          <Typography.Text copyable className="break-all font-mono">
            {plan.digest}
          </Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label="版本清单摘要" span={2}>
          <span className="break-all font-mono">{payload.manifest_sha256}</span>
        </Descriptions.Item>
        <Descriptions.Item label="要求门禁">{payload.required_gates?.join('、') || '默认'}</Descriptions.Item>
        <Descriptions.Item label="最少健康目标数">{payload.request.min_healthy_targets || '已关闭'}</Descriptions.Item>
        <Descriptions.Item label="发布窗口">
          {payload.windows?.map((w, i) => (
            <div key={i}>
              {w.frozen ? '冻结' : '开放'} {w.start}–{w.end} {w.time_zone}
            </div>
          )) || '未限定'}
        </Descriptions.Item>
      </Descriptions>
      {partial ? <Alert type="warning" showIcon title="目标部分可见或身份已变化，请检查绑定后重新生成计划。" /> : null}
      {payload.request.waves.map((wave, i) => {
        const members = visible.filter((t) => wave.targets.includes(t.target_id))
        if (!members.length) return null
        return (
          <section key={i} className="grid min-w-0 gap-2">
            <strong>{partial ? '可见目标' : `第 ${i + 1} 波 · 最大并发 ${wave.max_parallel}`}</strong>
            {members.map((t) => {
              const cr = plan.approvals?.[t.target_id]?.receipt
              return (
                <div key={t.target_id} className="grid min-w-0 gap-1 border-b pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag>{t.channel === 'helm' ? channelLabel.helm : channelLabel.native_k8s}</Tag>
                    <strong>
                      {t.cluster}/{t.namespace}
                    </strong>
                    <GroupLink {...props} target={targets.find((target) => target.id === t.target_id)!} />
                    {cr ? (
                      <Button
                        size="small"
                        type="link"
                        onClick={() =>
                          navigate(
                            agentTabPath('approvals', query, {
                              approval: 'change',
                              deliveryCR: cr.name,
                              deliveryNamespace: cr.namespace,
                              deliveryUID: cr.uid,
                            }),
                          )
                        }
                      >
                        查看变更单 {cr.name} · 需 {cr.required_approvers} 人
                      </Button>
                    ) : (
                      <span>未提审</span>
                    )}
                  </div>
                  <div>
                    起始稳定版本 {t.stable_version_id || '未记录'} → {plan.version_id}
                  </div>
                  <details className="break-all text-xs text-ink-sub">
                    <summary className="cursor-pointer">目标身份与变更摘要</summary>
                    <div>
                      目标 {t.target_id} · 集群 UID {t.cluster_uid} · 注册 UID {t.registration_uid} · 组 UID {t.group_uid}
                    </div>
                    <div>起始状态 {t.start_sha256}</div>
                    <div>策略 {t.policy_sha256}</div>
                    {t.changes?.map((c, j) => (
                      <div key={j}>
                        {c.component} · 阶段 {c.phase} · 顺序 {c.order} · {c.digest}
                      </div>
                    ))}
                    {cr ? (
                      <div>
                        变更单 UID {cr.uid} · 有效期至 {cr.expires_at}
                      </div>
                    ) : null}
                  </details>
                </div>
              )
            })}
          </section>
        )
      })}
      {!partial && !expired && permissions?.can_submit_approval && context.currentUser === plan.created_by ? (
        <ApprovalForm {...props} />
      ) : null}
      <div className="text-xs text-ink-sub">
        生产或 Helm 目标需逐一提审。变更单已绑定仅表示已提交，执行时服务端会重新核对审批、窗口和目标身份。
      </div>
      {permissions?.can_execute && rollback && ready && visible.length === 1 ? (
        <ExecuteRecovery context={context} target={visible[0]!} plan={plan} onDone={onExecute} />
      ) : null}
      {permissions?.can_execute && !rollback ? (
        <div>
          <Popconfirm
            title="确认执行当前发布计划？"
            description={`将按计划 ${plan.id} 向 ${visible.length} 个目标发布 ${plan.version_id}，可能发生实际变更。`}
            onConfirm={() => execute.mutate()}
            disabled={!ready}
          >
            <Button type="primary" loading={execute.isPending} disabled={!ready}>
              执行发布
            </Button>
          </Popconfirm>
        </div>
      ) : null}
      {execute.error ? <Alert type="error" title={errorMessage(execute.error)} showIcon /> : null}
    </div>
  )
}
