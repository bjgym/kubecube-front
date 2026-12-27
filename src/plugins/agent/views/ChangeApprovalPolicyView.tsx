import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, InputNumber, Space, Typography, message } from 'antd'
import { RefreshCw, Save, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import {
  changeApprovalCountError,
  DEFAULT_CHANGE_APPROVAL_COUNTS,
  MAX_CHANGE_APPROVERS,
  normalizeChangeApprovalCounts,
} from '@/domain/agent-modification'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import type { AgentChangeApprovalCounts } from '@/types/agent'
import type { RoleIdentities } from '@/types/api'
import { userFacingError } from '../../shared'

const ENVIRONMENT_FIELDS: Array<{
  key: keyof AgentChangeApprovalCounts
  label: string
  hint: string
  test: string
}> = [
  {
    key: 'dev',
    label: '开发环境',
    hint: '由环境标签判定为 dev 的集群、项目或空间中的变更单。',
    test: 'change-approval-dev',
  },
  {
    key: 'staging',
    label: '预发环境',
    hint: '由环境标签判定为 staging 的变更单。',
    test: 'change-approval-staging',
  },
  {
    key: 'prod',
    label: '生产环境',
    hint: '生产及未标注环境的变更单；默认需要两名不同审批人（发起人不计入）。',
    test: 'change-approval-prod',
  },
]

/**
 * Platform-level approval policy.
 *
 * The platform owns one approval rule: how many distinct people a ChangeRequest
 * needs in dev, staging and prod. Modification approvals are answered at the
 * session level (resource-type toggles plus advanced per-resource permissions)
 * and are deliberately not configured here.
 */
export function ChangeApprovalPolicyView({ api, identities }: { api: AgentApi; identities?: RoleIdentities }) {
  const queryClient = useQueryClient()
  const policy = useQuery({
    queryKey: ['agent', 'change-approval-policy'],
    queryFn: () => api.getChangeApprovalPolicy(),
    retry: false,
  })
  const [edited, setEdited] = useState<AgentChangeApprovalCounts | null>(null)
  const [saveError, setSaveError] = useState('')
  const persisted = normalizeChangeApprovalCounts(policy.data?.effective ?? DEFAULT_CHANGE_APPROVAL_COUNTS)
  const draft = edited ?? persisted

  const editable = Boolean(policy.data?.editable ?? identities?.platformAdmin)
  const validationError = changeApprovalCountError(draft)

  const save = useMutation({
    mutationFn: (counts: AgentChangeApprovalCounts) => api.updateChangeApprovalPolicy(counts),
    onSuccess: () => {
      setSaveError('')
      setEdited(null)
      void message.success('已保存平台变更单审批策略')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'change-approval-policy'] })
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const resetToSaved = () => {
    setEdited(null)
    setSaveError('')
  }

  return (
    <div data-test="change-approval-policy">
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="平台级只管理变更单审批"
        description="变更单是 AI 在沙箱里验证过的改动，审批只记录决定；达到这里的审批人数后进入已通过，由人经外部通道落地。会话级修改申请（修改具体工作负载）按会话的审批策略决定：按资源类型配置是否审批，具体资源的审批权限在会话高级设置中细化。"
      />
      {policy.isError ? (
        policy.error instanceof ApiError && policy.error.status === 403 ? (
          <Alert
            className="mb-3"
            type="info"
            showIcon
            title="当前身份无权查看平台审批策略"
            description="平台级变更单审批策略由平台管理员查看和配置；会话级修改申请审批请在会话的审批策略中配置。"
          />
        ) : (
          <Alert className="mb-3" type="error" showIcon title="平台审批策略加载失败" description={userFacingError(policy.error)} />
        )
      ) : null}
      {!editable && !policy.isLoading && !policy.isError ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title="平台审批策略仅平台管理员可修改"
          description="当前展示的是平台正在生效的变更单审批人数；如需调整，请联系平台管理员。"
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="min-w-0">
              <SectionTitle>
                <ShieldCheck size={15} className="mr-1.5 inline" />
                变更单审批
              </SectionTitle>
              <Typography.Text type="secondary">仅影响变更单（ChangeRequest），不会改变权限申请或修改申请的审批人数。</Typography.Text>
            </div>
          }
          end={
            <Space wrap>
              <Button icon={<RefreshCw size={14} />} loading={policy.isFetching} onClick={() => void policy.refetch()}>
                刷新
              </Button>
              {editable ? (
                <Button
                  type="primary"
                  icon={<Save size={14} />}
                  data-test="save-change-approval-policy"
                  loading={save.isPending}
                  disabled={Boolean(validationError) || save.isPending}
                  onClick={() => {
                    if (validationError) {
                      setSaveError(validationError)
                      return
                    }
                    setSaveError('')
                    save.mutate(draft)
                  }}
                >
                  保存审批策略
                </Button>
              ) : null}
            </Space>
          }
        />
        <div className="grid gap-4 md:grid-cols-3">
          {ENVIRONMENT_FIELDS.map((field) => (
            <div key={field.key} className="rounded-md border border-line-soft p-3">
              <label htmlFor={field.test}>
                <Typography.Text strong>{field.label}</Typography.Text>
              </label>
              <div className="mt-2 flex items-center gap-2">
                <InputNumber
                  id={field.test}
                  aria-label={`${field.label}审批人数`}
                  data-test={field.test}
                  min={0}
                  max={MAX_CHANGE_APPROVERS}
                  precision={0}
                  value={draft[field.key]}
                  disabled={!editable || save.isPending}
                  onChange={(value) =>
                    setEdited((current) => ({
                      ...(current ?? persisted),
                      [field.key]: typeof value === 'number' ? value : 0,
                    }))
                  }
                />
                <Typography.Text type="secondary">名不同审批人</Typography.Text>
              </div>
              <div className="mt-1 text-xs text-ink-weak">{field.hint}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-weak">
          <span>
            审批人数可选 0–{MAX_CHANGE_APPROVERS}；0
            表示该环境无需人工审批。发起会话不计入审批人数，同一人重复审批只算一次。未保存过时默认开发 0、预发 1、生产 2。
          </span>
          {editable ? (
            <Button type="link" size="small" data-test="reset-change-approval-policy" disabled={save.isPending} onClick={resetToSaved}>
              恢复为当前生效值
            </Button>
          ) : null}
        </div>
        {validationError ? <Alert className="mt-3" type="warning" showIcon title="审批人数无效" description={validationError} /> : null}
        {saveError ? (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            data-test="change-approval-save-error"
            title="保存平台审批策略未完成"
            description={saveError}
          />
        ) : null}
      </Panel>
      <div className="mt-3 text-xs text-ink-weak">
        <Typography.Text strong>变更单如何审批：</Typography.Text>
        会话所有者以外、具有目标空间变更单写权限的人可以审批或驳回；达到上述人数后变更单进入「已通过」，由人通过
        Helm、流水线等外部通道落地后再回来确认落地。AI 与平台都不会自动应用变更单。
      </div>
    </div>
  )
}
