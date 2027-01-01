import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Select, Alert, Button, Table, Tag, Typography, message } from 'antd'
import { RefreshCw, Save } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { CHANGE_ENVIRONMENT_OPTIONS } from '@/domain/agent-session-unified'
import { userApi } from '@/api/auth'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { RoleIdentities } from '@/types/api'
import type { AgentDeploymentEnvironment } from '@/types/agent-session-unified'
import { userFacingError } from '../../shared'

type Reviewers = Partial<Record<AgentDeploymentEnvironment, string[]>>
export function ChangeApprovalPolicyView({ api, identities }: { api: AgentApi; identities?: RoleIdentities }) {
  const msg = useMessage()

  const compact = useCompactLayout(680)
  const queryClient = useQueryClient()
  const [editedUsers, setEditedUsers] = useState<Reviewers | null>(null)
  const [saveError, setSaveError] = useState('')
  const canEdit = Boolean(identities?.platformAdmin)

  const policies = useQuery({
    queryKey: ['agent', 'change-approval-policies'],
    queryFn: () => api.listChangeApprovalPolicies(),
    retry: false,
  })
  const policy = useMemo(() => policies.data?.items.find((item) => item.metadata.name === 'platform'), [policies.data])
  const users = useQuery({ queryKey: ['governance-users'], queryFn: () => userApi.list({ pageNum: 1, pageSize: 1000 }), enabled: canEdit })
  const reviewers = editedUsers ?? policy?.spec.finalApprovers ?? {}

  const needsMigration = (env: AgentDeploymentEnvironment) =>
    policy?.spec.requiredApprovers?.[env] !== undefined && reviewers[env] === undefined

  const resetToSaved = () => {
    setEditedUsers(null)
    setSaveError('')
  }
  const save = useMutation({
    mutationFn: () => api.updateChangeApprovalPolicy('platform', { ...policy?.spec, finalApprovers: reviewers }),
    onSuccess: () => {
      resetToSaved()
      void message.success(msg('平台变更单最终审批人已保存，仅影响之后的变更单'))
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
  const hint = (value?: string[]) => (
    <Typography.Text type="secondary">{value?.length ? msg('任一指定审批人决定，首次决定生效') : msg('由会话所有者审批')}</Typography.Text>
  )
  return (
    <div className="grid grid-cols-1 gap-3" data-test="change-approval-policy">
      <Alert
        type="info"
        showIcon
        title={msg('变更单最终审批人')}
        description={msg('按正式目标环境选择审批人。未指定时由会话所有者审批。修改仅对新变更单生效，不影响权限申请和修改申请。')}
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
          title={msg('仅平台管理员可以修改变更单最终审批人')}
          description={msg('当前账号可以查看平台变更单最终审批人；如需调整，请联系平台管理员。')}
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
                  disabled={!editedUsers || save.isPending || !policies.isSuccess || policies.isFetching}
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
                disabled={!canEdit || !policies.isSuccess || policies.isFetching}
                onClick={() => save.mutate()}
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
              title: compact ? msg('部署环境与最终审批人') : msg('最终审批人'),
              key: 'count',
              width: compact ? undefined : 220,
              render: (_, row) => (
                <div className="flex flex-wrap items-center justify-between gap-2" data-test={`change-approval-count-${row.value}`}>
                  {compact && environment(row)}
                  <Select
                    mode="multiple"
                    showSearch
                    allowClear
                    className="w-full"
                    aria-label={msg('{{0}}最终审批人', row.label)}
                    value={reviewers[row.value] ?? []}
                    placeholder={msg('会话所有者')}
                    disabled={!canEdit || !policies.isSuccess || save.isPending}
                    options={(users.data?.items ?? []).map((u) => ({ value: u.metadata.name, label: u.metadata.name }))}
                    onChange={(value) => setEditedUsers({ ...reviewers, [row.value]: value })}
                  />
                  {needsMigration(row.value) && (
                    <div className="w-full">
                      <Typography.Text type="warning">
                        {msg('旧审批人数尚未迁移，沙箱暂不能提单。请选择终审人或明确指定会话所有者。')}
                      </Typography.Text>
                      {canEdit && (
                        <Button
                          type="link"
                          size="small"
                          disabled={save.isPending}
                          onClick={() => setEditedUsers({ ...reviewers, [row.value]: [] })}
                        >
                          {msg('指定会话所有者')}
                        </Button>
                      )}
                    </div>
                  )}
                  {compact && !needsMigration(row.value) && <div className="w-full">{hint(reviewers[row.value])}</div>}
                </div>
              ),
            },
            {
              title: msg('说明'),
              key: 'hint',
              hidden: compact,
              render: (_, row) => (needsMigration(row.value) ? msg('等待管理员确认') : hint(reviewers[row.value])),
            },
          ]}
        />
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
