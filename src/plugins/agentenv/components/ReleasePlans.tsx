import { useMessage } from '@/shell/i18n/messages'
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

type PlanForm = Omit<PlanRequest, 'expires_at'> & { minutes: number }

export function CreatePlan({ context, id, envs, targets, onCreated }: ReleaseScope & { onCreated: (plan: ReleasePlan) => void }) {
  const msg = useMessage()
  const required = [{ required: true, message: msg('请选择') }]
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
        {msg('新建发布计划')}
      </Button>
      <Modal
        open={open}
        afterClose={() => form.resetFields()}
        title={msg('新建发布计划')}
        width={720}
        confirmLoading={plan.isPending}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        okText={msg('生成计划')}
        okButtonProps={{ disabled: Boolean(versions.error) || plan.isPending }}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(value) => plan.mutate(value)}
          initialValues={{ minutes: 60, min_healthy_targets: 0, waves: [{ targets: [], max_parallel: 1 }] }}
          disabled={plan.isPending}
        >
          <Form.Item name="version_id" label={msg('候选版本')} rules={required}>
            <Select
              loading={versions.isLoading}
              placeholder={msg('选择可晋级的封存版本')}
              options={versions.data?.items?.map((v) => ({
                value: v.id,
                label: `V${v.version_no} · ${v.id}${v.preview_only ? ' · ' + msg('仅预览') : ''}`,
                disabled: v.preview_only,
              }))}
            />
          </Form.Item>
          <div className="grid gap-3 sm:grid-cols-2">
            <Form.Item name="environment_id" label={msg('逻辑环境')} rules={required}>
              <Select
                options={envs.map((e) => ({ label: e.name + ' · ' + msg(tierLabel[e.tier]), value: e.id }))}
                onChange={() => form.resetFields(['waves'])}
              />
            </Form.Item>
            <Form.Item name="minutes" label={msg('有效时长（分钟）')} rules={[{ required: true, type: 'integer', min: 1 }]}>
              <InputNumber min={1} precision={0} />
            </Form.Item>
          </div>
          <Form.Item
            name="min_healthy_targets"
            label={msg('最少健康目标数')}
            extra={msg('每批派发前，排除本批目标后，其余目标中仍须健康的数量。按目标计数，填 0 关闭。')}
            rules={[{ required: true, type: 'integer', min: 0, max: 128, message: msg('请填写 0 至 128 的整数') }]}
          >
            <InputNumber min={0} max={128} precision={0} />
          </Form.Item>
          <p className="mb-3 text-xs text-ink-sub">
            {msg('请逐波选择具体目标。只观察、被阻塞或正在执行的目标不可选。生成计划只执行预检。')}
          </p>
          <Form.List name="waves">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name }) => (
                  <div key={key} className="flex flex-wrap items-center gap-3">
                    <Form.Item
                      className="min-w-0 flex-1"
                      name={[name, 'targets']}
                      label={msg('第 {{0}} 波目标', name + 1)}
                      rules={[{ type: 'array', required: true, min: 1, message: msg('至少选择一个具体目标') }]}
                    >
                      <Select disabled={!envID || plan.isPending} mode="multiple" options={choices} placeholder={msg('选择目标')} />
                    </Form.Item>
                    <Form.Item
                      name={[name, 'max_parallel']}
                      label={msg('最大并发')}
                      rules={[{ type: 'integer', required: true, min: 1, max: 32 }]}
                    >
                      <InputNumber min={1} max={32} precision={0} />
                    </Form.Item>
                    <Button danger type="link" disabled={fields.length === 1 || plan.isPending} onClick={() => remove(name)}>
                      {msg('删除波次')}
                    </Button>
                  </div>
                ))}
                <Button onClick={() => add({ targets: [], max_parallel: 1 })}>{msg('添加波次')}</Button>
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
  const msg = useMessage()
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
      <summary className="cursor-pointer font-medium">{msg('提交审批 · {{0}} 个目标尚未提审', targets.length)}</summary>
      <p className="my-3 text-xs text-ink-sub">{msg('填写本人在各目标命名空间内的沙箱会话。令牌仅随本次请求提交，提交时清空。')}</p>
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
            {[msg('会话名称'), msg('会话 UID'), msg('会话令牌')].map((label, j) => (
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
        {failed ? (
          <Alert className="mb-2" type="error" showIcon title={msg('提审未完成，请刷新后核对已绑定的变更单，只重试剩余目标。')} />
        ) : null}
        <Button htmlType="submit" loading={pending}>
          {msg('提交审批')}
        </Button>
      </form>
    </details>
  )
}

export function PlanDetails(props: Details) {
  const msg = useMessage()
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
          title={msg('单目标回退计划 · 原发布 {{0}}', rollback.release_id)}
          description={
            <div className="break-all">
              {msg('原因 {{0}}', rollback.reason)}
              <div>{msg('基线计划摘要 {{0}}', rollback.baseline_digest)}</div>
            </div>
          }
        />
      ) : null}
      <Descriptions size="small" bordered column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}>
        <Descriptions.Item label={msg('逻辑环境')}>
          {envs.find((e) => e.id === plan.environment_id)?.name || plan.environment_id} · {msg(tierLabel[payload.tier])}
        </Descriptions.Item>
        <Descriptions.Item label={msg('候选版本')}>{plan.version_id}</Descriptions.Item>
        <Descriptions.Item label={msg('计划创建人')}>{plan.created_by}</Descriptions.Item>
        <Descriptions.Item label={msg('有效期至')}>
          {payload.request.expires_at} {expired ? <Tag color="warning">{msg('已过期')}</Tag> : null}
        </Descriptions.Item>
        <Descriptions.Item label={msg('计划摘要')} span={2}>
          <Typography.Text copyable className="break-all font-mono">
            {plan.digest}
          </Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label={msg('版本清单摘要')} span={2}>
          <span className="break-all font-mono">{payload.manifest_sha256}</span>
        </Descriptions.Item>
        <Descriptions.Item label={msg('要求门禁')}>{payload.required_gates?.join(msg('、')) || msg('默认')}</Descriptions.Item>
        <Descriptions.Item label={msg('最少健康目标数')}>{payload.request.min_healthy_targets || msg('已关闭')}</Descriptions.Item>
        <Descriptions.Item label={msg('发布窗口')}>
          {payload.windows?.map((w, i) => (
            <div key={i}>
              {w.frozen ? msg('冻结') : msg('开放')} {w.start}–{w.end} {w.time_zone}
            </div>
          )) || msg('未限定')}
        </Descriptions.Item>
      </Descriptions>
      {partial ? <Alert type="warning" showIcon title={msg('目标部分可见或身份已变化，请检查绑定后重新生成计划。')} /> : null}
      {payload.request.waves.map((wave, i) => {
        const members = visible.filter((t) => wave.targets.includes(t.target_id))
        if (!members.length) return null
        return (
          <section key={i} className="grid min-w-0 gap-2">
            <strong>{partial ? msg('可见目标') : msg('第 {{0}} 波 · 最大并发 {{1}}', i + 1, wave.max_parallel)}</strong>
            {members.map((t) => {
              const cr = plan.approvals?.[t.target_id]?.receipt
              return (
                <div key={t.target_id} className="grid min-w-0 gap-1 border-b pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag>{msg(t.channel === 'helm' ? channelLabel.helm : channelLabel.native_k8s)}</Tag>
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
                        {msg('查看变更单 {{0}} · 需 {{1}} 人', cr.name, cr.required_approvers)}
                      </Button>
                    ) : (
                      <span>{msg('未提审')}</span>
                    )}
                  </div>
                  <div>{msg('起始稳定版本 {{0}} → {{1}}', t.stable_version_id || msg('未记录'), plan.version_id)}</div>
                  <details className="break-all text-xs text-ink-sub">
                    <summary className="cursor-pointer">{msg('目标身份与变更摘要')}</summary>
                    <div>
                      {msg(
                        '目标 {{0}} · 集群 UID {{1}} · 注册 UID {{2}} · 组 UID {{3}}',
                        t.target_id,
                        t.cluster_uid,
                        t.registration_uid,
                        t.group_uid,
                      )}
                    </div>
                    <div>{msg('起始状态 {{0}}', t.start_sha256)}</div>
                    <div>{msg('策略 {{0}}', t.policy_sha256)}</div>
                    {t.changes?.map((c, j) => (
                      <div key={j}>{msg('{{0}} · 阶段 {{1}} · 顺序 {{2}} · {{3}}', c.component, c.phase, c.order, c.digest)}</div>
                    ))}
                    {cr ? <div>{msg('变更单 UID {{0}} · 有效期至 {{1}}', cr.uid, cr.expires_at)}</div> : null}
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
        {msg('生产或 Helm 目标需逐一提审。变更单已绑定仅表示已提交，执行时服务端会重新核对审批、窗口和目标身份。')}
      </div>
      {permissions?.can_execute && rollback && ready && visible.length === 1 ? (
        <ExecuteRecovery context={context} target={visible[0]!} plan={plan} onDone={onExecute} />
      ) : null}
      {permissions?.can_execute && !rollback ? (
        <div>
          <Popconfirm
            title={msg('确认执行当前发布计划？')}
            description={msg('将按计划 {{0}} 向 {{1}} 个目标发布 {{2}}，可能发生实际变更。', plan.id, visible.length, plan.version_id)}
            onConfirm={() => execute.mutate()}
            disabled={!ready}
          >
            <Button type="primary" loading={execute.isPending} disabled={!ready}>
              {msg('执行发布')}
            </Button>
          </Popconfirm>
        </div>
      ) : null}
      {execute.error ? <Alert type="error" title={errorMessage(execute.error)} showIcon /> : null}
    </div>
  )
}
