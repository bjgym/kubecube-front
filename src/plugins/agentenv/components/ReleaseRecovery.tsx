import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm } from 'antd'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import {
  canRecover,
  rollbackRequest,
  verifyAppScope,
  type PlanTarget,
  type RecoveryBaseline,
  type ReleaseExecution,
  type ReleasePlan,
} from '../domain/releases'

function Proof({ baseline }: { baseline: RecoveryBaseline }) {
  const msg = useMessage()
  return (
    <div className="grid min-w-0 gap-1 break-all text-xs">
      <div>{msg('恢复版本 {{0}} · 基线执行 {{1}}', baseline.version_id, baseline.execution_id)}</div>
      {baseline.helm_revision ? <div>{msg('Helm 目标修订 {{0}}', baseline.helm_revision)}</div> : null}
      <div>{msg('基线计划摘要 {{0}}', baseline.plan_digest)}</div>
      <div>{msg('配置摘要 {{0}}', baseline.config_sha256)}</div>
    </div>
  )
}
interface Props {
  context: AgentEnvContext
  target: PlanTarget
}

export function PrepareRecovery({ context, target, run, onCreated }: Props & { run: ReleaseExecution; onCreated: (id: string) => void }) {
  const msg = useMessage()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm<{ reason: string; minutes: number }>()
  const proof = useQuery({
    queryKey: ['agentenv', 'baseline', 'recovery', context.currentUser, run.app_id, run.id, run.digest, target.target_id],
    queryFn: ({ signal }) => context.api.recoveryBaseline(run.id, target.target_id, { signal }),
    enabled: open,
    retry: false,
    gcTime: 0,
  })
  const create = useMutation({
    mutationFn: ({ reason, minutes }: { reason: string; minutes: number }) => {
      if (!proof.data || proof.error || proof.isFetching) throw new Error(msg('请先核对恢复基线'))
      return context.api.planRelease(run.app_id, rollbackRequest(run, target, proof.data, reason, minutes))
    },
    onSuccess: (p) => {
      setOpen(false)
      onCreated(p.id)
    },
  })
  if (!canRecover(run, target.target_id)) return null
  return (
    <>
      <div>
        <Button
          size="small"
          onClick={() => {
            create.reset()
            if (proof.data) void proof.refetch()
            setOpen(true)
          }}
        >
          {msg('核对回退基线')}
        </Button>
      </div>
      <Modal
        title={msg('回退计划 · {{0}}/{{1}}', target.cluster, target.namespace)}
        open={open}
        afterClose={() => form.resetFields()}
        onCancel={() => setOpen(false)}
        okText={msg('生成回退计划')}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
        okButtonProps={{ disabled: !proof.data || proof.isFetching || proof.isError }}
      >
        {proof.error ? (
          <Alert type="warning" showIcon title={msg('无可用回退基线')} description={errorMessage(proof.error)} />
        ) : proof.data ? (
          <Proof baseline={proof.data} />
        ) : (
          <div>{msg('正在核对目标历史…')}</div>
        )}
        <Form layout="vertical" className="mt-3" form={form} initialValues={{ minutes: 60 }} onFinish={(data) => create.mutate(data)}>
          <Form.Item label={msg('回退原因')} name="reason" rules={[{ required: true, whitespace: true, message: msg('请填写回退原因') }]}>
            <Input.TextArea rows={2} maxLength={256} placeholder={msg('仅填写故障和恢复原因，勿填敏感信息')} />
          </Form.Item>
          <Form.Item label={msg('有效时长（分钟）')} name="minutes" rules={[{ required: true, type: 'integer', min: 1 }]}>
            <InputNumber min={1} precision={0} />
          </Form.Item>
        </Form>
        <div className="text-xs text-ink-sub">{msg('本次只对选中的一个目标生成计划。数据库变更需单独核对。')}</div>
        {create.error ? <Alert type="error" showIcon title={errorMessage(create.error)} /> : null}
      </Modal>
    </>
  )
}

export function ExecuteRecovery({ context, plan, target, onDone }: Props & { plan: ReleasePlan; onDone: (releaseID: string) => void }) {
  const msg = useMessage()
  const rollback = plan.payload.request.rollback!
  const sourceID = rollback.release_id
  const source = useQuery({
    queryKey: ['agentenv', 'baseline', 'recovery-check', context.currentUser, plan.app_id, plan.id, plan.digest, sourceID],
    queryFn: async ({ signal }) => {
      const detail = await context.api.releaseDetails(sourceID, { signal })
      const run = verifyAppScope(detail.execution, context, plan.app_id)
      if (
        run.id !== sourceID ||
        run.environment_id !== plan.environment_id ||
        !canRecover(run, target.target_id) ||
        !run.target_ids.includes(target.target_id)
      )
        throw new Error(msg('原发布结果不允许回退，请先核对目标状态'))
      const proof = await context.api.recoveryBaseline(sourceID, target.target_id, { signal })
      if (proof.plan_digest !== rollback.baseline_digest || proof.version_id !== plan.version_id)
        throw new Error(msg('回退基线已发生变化，请重新生成计划'))
      return proof
    },
    retry: false,
    refetchOnMount: 'always',
    gcTime: 0,
  })
  const execute = useMutation({
    mutationFn: () => context.api.rollbackRelease(sourceID, target.target_id, plan.id, plan.digest),
    onSuccess: () => onDone(sourceID),
  })
  if (source.error)
    return (
      <Alert
        type="warning"
        title={errorMessage(source.error)}
        action={<Button onClick={() => void source.refetch()}>{msg('重新核对')}</Button>}
      />
    )
  if (!source.data || source.isFetching) return <div>{msg('正在核对原发布与回退基线…')}</div>
  return (
    <div className="grid min-w-0 gap-2">
      <Proof baseline={source.data} />
      <div>
        <Popconfirm
          title={msg('确认执行单目标回退？')}
          description={msg(
            '仅将 {{0}}/{{1}} 的 {{2}} 回退到 {{3}}。已执行的数据库迁移不会自动撤销。',
            target.cluster,
            target.namespace,
            target.group_name,
            plan.version_id,
          )}
          okText={msg('确认回退')}
          okButtonProps={{ danger: true }}
          onConfirm={() => execute.mutate()}
        >
          <Button danger loading={execute.isPending}>
            {msg('执行回退')}
          </Button>
        </Popconfirm>
      </div>
      {execute.error ? <Alert type="error" title={errorMessage(execute.error)} showIcon /> : null}
    </div>
  )
}
