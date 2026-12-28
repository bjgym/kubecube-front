import { useMutation } from '@tanstack/react-query'
import { Alert, Button, Empty, Popconfirm, Tag, Timeline } from 'antd'
import { useEffect, useState } from 'react'
import { errorMessage } from '../domain/helpers'
import {
  gateSummary,
  observedVersion,
  releaseControl,
  releaseLabels,
  visibleTargets,
  type ReleaseDetail,
  type ReleasePlan,
  type ReleaseScope,
} from '../domain/releases'

import { PrepareRecovery } from './ReleaseRecovery'

type Props = ReleaseScope & {
  detail: ReleaseDetail
  plan: ReleasePlan
  canExecute: boolean
  canPlan: boolean
  openPlan: (id?: string) => void
}
const recommendations: Record<string, string> = {
  Paused: '先核对未通过的门禁和变更单，再由执行人判断下一步。',
  PausedUnknown: '缺少可靠结果。请核对实物状态与最近的证据，避免重复执行。',
  ManualIntervention: '请执行人核对已生效的变更、迁移记录与恢复边界。',
  Cancelling: '等待执行中的操作完成核对，暂不派发新操作。',
  Cancelled: '已完成的变更可能仍在生效，请逐一核对目标。',
  RollingBack: '等待回退执行结束，核对数据库与应用版本是否兼容。',
  RolledBack: '请确认服务指标与数据状态均已恢复。',
  Failed: '检查失败步骤和最近一份有效证据。',
}
const confirmations = {
  cancel: {
    label: '申请取消',
    title: '申请取消后续派发？',
    description: '已执行的变更不会自动撤销。请在取消后继续核对状态。',
  },
  reconcile: {
    label: '只读对账',
    title: '重新核对已下发的变更？',
    description: '只回读目标状态并记录结果，不重新下发。对账通过后仍需执行人确认。',
  },
  start: {
    label: '确认启动',
    title: '从首波开始发布？',
    description: '尚无派发记录。服务端将重新校验计划与审批，通过后开始首波。',
  },
  resume: {
    label: '继续发布',
    title: '继续尚未派发的波次？',
    description: '服务端将复核已完成的波次和审批，通过后从下一波开始派发。',
  },
  finish: {
    label: '确认完成',
    title: '复核末波并完成发布？',
    description: '全部波次均有就绪记录。服务端将重新核验结果，不重复派发。',
  },
}
export function ReleaseTimeline({ context, detail, targets, plan, canExecute, canPlan, openPlan, refresh }: Props) {
  const { execution: e } = detail
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000)
    return () => clearInterval(timer)
  }, [])
  const control = useMutation({
    mutationFn: (action: keyof typeof confirmations) => {
      if (action === 'cancel') return context.api.cancelRelease(e.id, e.digest)
      if (action === 'reconcile') return context.api.reconcileRelease(e.id, e.digest)
      return context.api.resumeRelease(e.id, e.digest)
    },
    onSettled: refresh,
  })
  if (
    e.plan_id !== plan.id ||
    e.version_id !== plan.version_id ||
    e.digest !== plan.digest ||
    e.environment_id !== plan.environment_id ||
    e.target_ids.length !== plan.target_ids.length ||
    e.target_ids.some((id, i) => id !== plan.target_ids[i])
  )
    return <Alert type="error" showIcon title="执行记录与冻结计划不匹配" />
  const visible = visibleTargets(plan, targets)
  const partial = visible.length !== e.target_ids.length
  const action = canExecute && !partial ? releaseControl(detail, plan, now) : undefined
  const steps = (detail.steps ?? []).filter(
    (s) =>
      s.release_id === e.id &&
      (!s.step.startsWith('rollback.') || s.target_id === e.payload?.rollback_target_id) &&
      visible.some((t) => s.target_id === t.target_id),
  )
  const audit = (detail.audit ?? []).filter((a) => (a.target_id ? visible.some((t) => a.target_id === t.target_id) : !partial))
  const events = [...steps, ...audit].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{e.id}</strong>
        {partial ? (
          <Tag color="warning">部分可见</Tag>
        ) : (
          <>
            <Tag color={e.status === 'Succeeded' ? 'success' : e.status === 'Running' ? 'processing' : 'warning'}>
              {releaseLabels[e.status] ?? e.status}
            </Tag>
            <span>第 {e.wave + 1} 波</span>
            {e.reason ? <span>{e.reason}</span> : null}
          </>
        )}
        <Button onClick={() => openPlan()}>查看冻结计划</Button>
        {action ? (
          <Popconfirm
            key={action}
            title={confirmations[action].title}
            description={confirmations[action].description}
            onConfirm={() => control.mutate(action)}
          >
            <Button danger={action === 'cancel'} loading={control.isPending}>
              {confirmations[action].label}
            </Button>
          </Popconfirm>
        ) : null}
      </div>
      {control.error ? <Alert showIcon type="error" title={errorMessage(control.error)} /> : null}
      <div className="text-xs text-ink-sub">
        {partial ? (
          <span>可见记录更新于 {steps.at(-1)?.created_at || e.created_at}</span>
        ) : (
          <>
            更新于 {e.updated_at} · 发起人 {e.created_by} · 计划摘要 <span className="break-all">{e.digest}</span>
          </>
        )}
      </div>
      {partial ? (
        <Alert showIcon type="warning" title="仅展示当前绑定且身份一致的目标，无法据此判断整体结果。" />
      ) : recommendations[e.status] ? (
        <Alert showIcon type="info" title="处理建议" description={recommendations[e.status]} />
      ) : null}
      {!partial && e.payload?.rollback_plan_id ? (
        <Alert
          showIcon
          type="info"
          title={`单目标回退 · ${e.payload.rollback_target_id}`}
          description={
            <div className="break-all">
              执行人 {e.payload.operator} · 原状态 {releaseLabels[e.payload.original_status || ''] || e.payload.original_status} · 原因{' '}
              {e.payload.reason}
              <div>回退计划摘要 {e.payload.rollback_digest}</div>
            </div>
          }
          action={<Button onClick={() => openPlan(e.payload?.rollback_plan_id)}>回退计划</Button>}
        />
      ) : null}
      <strong>逐目标版本</strong>
      <div className="grid gap-2">
        {visible.map((t) => {
          const history = steps.filter((s) => s.target_id === t.target_id)
          const latest = history.at(-1)
          const wave = plan.payload.request.waves.findIndex((w) => w.targets.includes(t.target_id))
          return (
            <section key={t.target_id} className="grid gap-1 break-all border-b pb-3">
              <div>
                {!partial && wave >= 0 ? <Tag>第 {wave + 1} 波</Tag> : null}
                <strong>
                  {t.cluster}/{t.namespace}
                </strong>{' '}
                · {t.group_name} · {t.target_id}
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  起始稳定版 <strong>{t.stable_version_id || '未记录'}</strong>
                </div>
                <div>
                  候选版 <strong>{e.version_id}</strong>
                </div>
                <div>
                  观测版 <strong>{observedVersion(detail, t) || '未知'}</strong>
                </div>
              </div>
              <div className="text-xs text-ink-sub">
                组 UID {t.group_uid} · {latest ? `最近证据 ${latest.id} · ${latest.created_at}` : '尚无执行证据'}
              </div>
              {canPlan && !partial ? <PrepareRecovery context={context} target={t} run={e} onCreated={openPlan} /> : null}
            </section>
          )
        })}
      </div>
      <strong>执行与审计时间线</strong>
      {events.length ? (
        <Timeline
          className="mt-2"
          items={events.map((event) => {
            const step = 'step' in event
            const target = visible.find((t) => t.target_id === event.target_id)
            const gate =
              step && target
                ? event.step.startsWith('rollback.')
                  ? gateSummary({ ...event, step: event.step.slice(9) }, target, target.stable_version_id || '', now)
                  : gateSummary(event, target, e.version_id, now)
                : undefined
            return {
              key: step ? 'step-' + event.id : 'audit-' + event.event_id,
              content: (
                <div className="grid min-w-0 gap-1 break-all">
                  <div>
                    <Tag>{step ? '执行' : '审计'}</Tag>
                    <strong>{step ? event.step : event.action}</strong> · {releaseLabels[event.status] ?? event.status}
                  </div>
                  <div className="text-xs text-ink-sub">
                    {event.created_at} · {event.actor} · {target ? target.cluster + '/' + target.namespace : '发布'}{' '}
                    {step ? `· 第 ${event.attempt} 次` : `· 发起人 ${event.initiator}`}
                  </div>
                  {gate ? <div>{gate}</div> : null}
                  {step && event.reason ? <div>{event.reason}</div> : null}
                  <div className="text-xs">{step ? '证据 ' + event.id : '事件 ' + event.event_id}</div>
                  {!step && event.approval_sha256 ? <div className="text-xs">审批摘要 {event.approval_sha256}</div> : null}
                </div>
              ),
            }
          })}
        />
      ) : (
        <Empty description="暂无可见执行证据" />
      )}
    </>
  )
}
