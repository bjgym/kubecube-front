import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal, Alert, Button, InputNumber, Table, Tag, Typography, message } from 'antd'
import { RefreshCw, Save } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import {
  CHANGE_ENVIRONMENT_OPTIONS,
  changeApprovalCountsOf,
  changeApprovalCountsProblem,
  changeApprovalSpecFromCounts,
  type ChangeApproverCounts,
} from '@/domain/agent-session-unified'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { RoleIdentities } from '@/types/api'
import { MAX_CHANGE_APPROVERS } from '@/types/agent-session-unified'
import type { AgentDeploymentEnvironment } from '@/types/agent-session-unified'
import { userFacingError } from '../../shared'

/**
 * The platform change-order approval policy.
 *
 * The platform keeps one threshold policy, for ChangeRequest quorum only:
 * development defaults to 0, staging to 1 and production to 2, each 0–5. The
 * policy is a singleton named `platform`; writing it uses the same PUT that
 * creates it. Permission requests and modification requests keep their own
 * fixed thresholds and are not moved by this page.
 */
export function ChangeApprovalPolicyView({ api, identities }: { api: AgentApi; identities?: RoleIdentities }) {
  const queryClient = useQueryClient()
  const [editedCounts, setEditedCounts] = useState<ChangeApproverCounts | null>(null)
  const [saveError, setSaveError] = useState('')
  const canEdit = Boolean(identities?.platformAdmin)

  const policies = useQuery({
    queryKey: ['agent', 'change-approval-policies'],
    queryFn: () => api.listChangeApprovalPolicies(),
    retry: false,
  })
  const policy = useMemo(() => policies.data?.items.find((item) => item.metadata.name === 'platform'), [policies.data])
  const counts = editedCounts ?? changeApprovalCountsOf(policy?.spec)

  const countsError = changeApprovalCountsProblem(counts)
  const save = useMutation({
    mutationFn: () => api.updateChangeApprovalPolicy('platform', changeApprovalSpecFromCounts(counts)),
    onSuccess: () => {
      setSaveError('')
      setEditedCounts(null)
      void message.success('平台变更单审批人数已保存，仅影响之后的变更单')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'change-approval-policies'] })
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const rows: Array<{ value: AgentDeploymentEnvironment; label: string }> = CHANGE_ENVIRONMENT_OPTIONS.map((environment) => ({
    value: environment.value,
    label: environment.label,
  }))

  return (
    <div data-test="change-approval-policy">
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="平台策略只保留变更单审批人数"
        description="这里配置各部署环境变更单所需的人工审批人数（0–5，开发默认 0、预发布默认 1、生产默认 2）。只有平台管理员可以修改；申请人不能计入自己的审批人数，同一审批人不能重复计数。修改只影响之后的变更单，权限申请与修改申请的人数基准保持不变；人数为 0 仍须通过必要验证与执行权限检查。"
      />
      {policies.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          title="变更单审批策略加载失败"
          description={userFacingError(policies.error)}
          action={
            <Button size="small" icon={<RefreshCw size={13} />} onClick={() => void policies.refetch()}>
              重试
            </Button>
          }
        />
      ) : null}
      {!canEdit ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title="仅平台管理员可以修改变更单审批人数"
          description="当前账号可以查看平台变更单审批人数；如需调整，请联系平台管理员。"
          data-test="change-approval-readonly"
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div>
              <Typography.Text strong>变更单审批</Typography.Text>
              <div className="mt-1 text-xs text-ink-weak">
                单例策略 <Typography.Text code>platform</Typography.Text>
                {!policies.isSuccess ? ' · 尚未取得当前规则' : policy ? ' · 已配置' : ' · 尚未创建，显示默认值（首次保存时创建）'}
              </div>
            </div>
          }
          end={
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={<RefreshCw size={14} />} loading={policies.isFetching} onClick={() => void policies.refetch()}>
                刷新
              </Button>
              <Button
                type="primary"
                icon={<Save size={14} />}
                loading={save.isPending}
                disabled={!canEdit || Boolean(countsError) || !policies.isSuccess || policies.isFetching}
                onClick={() => {
                  if (countsError) {
                    setSaveError(countsError)
                    return
                  }
                  setSaveError('')
                  const previous = changeApprovalCountsOf(policy?.spec)
                  const reduced = rows.filter((row) => counts[row.value] < previous[row.value])
                  if (reduced.length)
                    Modal.confirm({
                      title: '确认降低审批门槛',
                      content: reduced.map((row) => (
                        <p key={row.value}>
                          {row.label} · {previous[row.value]} → {counts[row.value]} 人
                        </p>
                      )),
                      okText: '确认降低',
                      cancelText: '取消',
                      onOk: () => save.mutateAsync(),
                    })
                  else save.mutate()
                }}
                data-test="save-change-approval-policy"
              >
                保存
              </Button>
            </div>
          }
        />
        <Table<{ value: AgentDeploymentEnvironment; label: string }>
          rowKey="value"
          dataSource={rows}
          pagination={false}
          size="small"
          data-test="change-approval-table"
          columns={[
            {
              title: '部署环境',
              dataIndex: 'label',
              width: 180,
              render: (_, row) => (
                <span className="flex items-center gap-2">
                  <span>{row.label}</span>
                  <Tag>{row.value}</Tag>
                </span>
              ),
            },
            {
              title: '所需审批人数',
              key: 'count',
              width: 220,
              render: (_, row) => (
                <span data-test={`change-approval-count-${row.value}`}>
                  <InputNumber
                    min={0}
                    max={MAX_CHANGE_APPROVERS}
                    precision={0}
                    value={counts[row.value as AgentDeploymentEnvironment]}
                    disabled={!canEdit || !policies.isSuccess || policies.isFetching}
                    aria-label={`${row.label}所需审批人数`}
                    onChange={(value) => {
                      const next = typeof value === 'number' && Number.isFinite(value) ? value : 0
                      setEditedCounts((current) => ({ ...(current ?? counts), [row.value]: next }))
                    }}
                  />
                </span>
              ),
            },
            {
              title: '说明',
              key: 'hint',
              render: (_, row) => {
                const value = counts[row.value as AgentDeploymentEnvironment]
                return (
                  <Typography.Text type="secondary" className="text-xs">
                    {value === 0 ? '无需人工审批，仍需满足验证与执行权限' : `需要 ${value} 位不同审批人通过；申请人不能计入自己的审批人数`}
                  </Typography.Text>
                )
              },
            },
          ]}
        />
        {countsError ? <Alert className="mt-3" type="error" showIcon title="人数不合法" description={countsError} /> : null}
        {saveError ? (
          <Alert className="mt-3" type="error" showIcon title="保存失败" description={saveError} data-test="change-approval-save-error" />
        ) : null}
      </Panel>
    </div>
  )
}
