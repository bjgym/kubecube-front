import { useMessage } from '@/shell/i18n/messages'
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
import { useCompactLayout } from '@/shell/use-media-query'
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
  const msg = useMessage()

  const compact = useCompactLayout(680)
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

  const resetToSaved = () => {
    setEditedCounts(null)
    setSaveError('')
  }
  const countsError = changeApprovalCountsProblem(counts)
  const save = useMutation({
    mutationFn: () => api.updateChangeApprovalPolicy('platform', changeApprovalSpecFromCounts(counts)),
    onSuccess: () => {
      resetToSaved()
      void message.success(msg('平台变更单审批人数已保存，仅影响之后的变更单'))
      void queryClient.invalidateQueries({ queryKey: ['agent', 'change-approval-policies'] })
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const rows: Array<{ value: AgentDeploymentEnvironment; label: string }> = CHANGE_ENVIRONMENT_OPTIONS.map((environment) => ({
    value: environment.value,
    label: environment.label,
  }))
  const environment = (row: (typeof rows)[number]) => (
    <span className="flex flex-wrap items-center gap-2">
      <span>{row.label}</span>
      <Tag>{row.value}</Tag>
    </span>
  )
  const hint = (value: number) => (
    <Typography.Text type="secondary" className="text-xs">
      {value === 0 ? msg('无需人工审批，仍需满足验证与执行权限') : msg('需要 {{0}} 位不同审批人通过；申请人不能计入自己的审批人数', value)}
    </Typography.Text>
  )

  return (
    <div className="grid grid-cols-1 gap-3" data-test="change-approval-policy">
      <Alert
        type="info"
        showIcon
        title={msg('平台策略只保留变更单审批人数')}
        description={msg(
          '仅平台管理员可设置审批人数（0–5 人）。开发、预发布、生产环境默认分别为 0、1、2 人。修改仅对新变更单生效，不影响权限申请和修改申请。',
        )}
      />
      {policies.isError ? (
        <Alert
          type="error"
          showIcon
          title={msg('变更单审批策略加载失败')}
          description={userFacingError(policies.error)}
          action={
            <Button size="small" icon={<RefreshCw size={13} />} onClick={() => void policies.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {!canEdit ? (
        <Alert
          type="info"
          showIcon
          title={msg('仅平台管理员可以修改变更单审批人数')}
          description={msg('当前账号可以查看平台变更单审批人数；如需调整，请联系平台管理员。')}
          data-test="change-approval-readonly"
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div>
              <Typography.Text strong>{msg('变更单审批')}</Typography.Text>
              <div className="mt-1 text-xs text-ink-weak">
                {msg('单例策略')} <Typography.Text code>platform</Typography.Text>
                {!policies.isSuccess
                  ? ' ' + msg('· 尚未取得当前规则')
                  : policy
                    ? ' ' + msg('· 已配置')
                    : ' ' + msg('· 尚未创建，显示默认值（首次保存时创建）')}
              </div>
            </div>
          }
          end={
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <Button
                  data-test="reset-change-approval-policy"
                  disabled={!editedCounts || save.isPending || !policies.isSuccess || policies.isFetching}
                  onClick={resetToSaved}
                >
                  {msg('恢复为当前生效值')}
                </Button>
              )}
              <Button icon={<RefreshCw size={14} />} loading={policies.isFetching} onClick={() => void policies.refetch()}>
                {msg('刷新')}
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
                      title: msg('确认降低审批门槛'),
                      content: reduced.map((row) => (
                        <p key={row.value}>
                          {row.label} · {previous[row.value]} → {counts[row.value]} {msg('人')}
                        </p>
                      )),
                      okText: msg('确认降低'),
                      cancelText: msg('取消'),
                      onOk: () => save.mutateAsync(),
                    })
                  else save.mutate()
                }}
                data-test="save-change-approval-policy"
              >
                {msg('保存')}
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
              title: msg('部署环境'),
              dataIndex: 'label',
              width: 180,
              hidden: compact,
              render: (_, row) => environment(row),
            },
            {
              title: compact ? msg('部署环境与所需审批人数') : msg('所需审批人数'),
              key: 'count',
              width: compact ? undefined : 220,
              render: (_, row) => (
                <div className="flex flex-wrap items-center justify-between gap-2" data-test={`change-approval-count-${row.value}`}>
                  {compact && environment(row)}
                  <InputNumber
                    min={0}
                    max={MAX_CHANGE_APPROVERS}
                    precision={0}
                    value={counts[row.value as AgentDeploymentEnvironment]}
                    disabled={!canEdit || save.isPending || !policies.isSuccess || policies.isFetching}
                    aria-label={msg('{{0}}所需审批人数', row.label)}
                    onChange={(value) => {
                      const next = typeof value === 'number' && Number.isFinite(value) ? value : 0
                      setEditedCounts((current) => ({ ...(current ?? counts), [row.value]: next }))
                    }}
                  />
                  {compact && <div className="w-full">{hint(counts[row.value])}</div>}
                </div>
              ),
            },
            {
              title: msg('说明'),
              key: 'hint',
              hidden: compact,
              render: (_, row) => hint(counts[row.value]),
            },
          ]}
        />
        {countsError ? <Alert className="mt-3" type="error" showIcon title={msg('人数不合法')} description={countsError} /> : null}
        {saveError ? (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            title={msg('保存失败')}
            description={saveError}
            data-test="change-approval-save-error"
          />
        ) : null}
      </Panel>
    </div>
  )
}
