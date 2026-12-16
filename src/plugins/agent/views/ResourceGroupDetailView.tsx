import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Table, Typography } from 'antd'
import { ArrowLeft, MessageSquare, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { ErrorState, LoadingState, StatusBadge, type Tone } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import type { ResourceGroup } from '@/types/agent'
import {
  groupConditionDetail,
  groupConditionHealthy,
  groupConditionMessage,
  groupConditionReasonLabel,
  groupConditionStatusLabel,
  groupConditionTypeLabel,
  groupConditions,
  groupHasFailure,
  groupOverview,
  groupPhaseLabel,
} from '@/domain/agent-group'
import { userFacingError } from '../../shared'
import { MemberList } from './ResourceGroupsView'

const phaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Degraded: 'danger' }

/**
 * A resource group as an object rather than a list row.
 *
 * `/control/agent/resource-groups/:namespace/:name` was its own page in the Vue
 * console: the overview the controller observed, then the member tab. The
 * rewrite folded every agent surface into one page with tabs and redirected this
 * path to it, so a group had no page of its own -- no environment, no group UID,
 * no default session mode or maximum TTL, and no way to reach the group's own
 * sessions.
 */
export function ResourceGroupDetailView({
  api,
  namespace,
  name,
  onBack,
  onOpenSessions,
}: {
  api: AgentApi
  namespace: string
  name: string
  onBack: () => void
  onOpenSessions: () => void
}) {
  const queryClient = useQueryClient()
  const [watchUntil, setWatchUntil] = useState(0)
  const group = useQuery({
    queryKey: ['agent', 'group', namespace, name],
    queryFn: () => api.getResourceGroup(namespace, name),
    enabled: Boolean(namespace && name),
    refetchInterval: () => (Date.now() < watchUntil ? 3000 : false),
  })
  const record = group.data as ResourceGroup | undefined
  const refresh = async () => {
    await Promise.all([
      group.refetch(),
      // The member list is a separate read; refreshing the page refreshes both
      // facts the page shows.
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', namespace, name] }),
    ])
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['应用中心', '资源组']}
        title={record?.spec.displayName || record?.metadata.name || name}
        description="查看资源组的成员计数与条件，声明或释放成员；进入该组的会话列表签发令牌。"
        actions={
          <>
            <Button icon={<ArrowLeft size={14} />} onClick={onBack}>
              返回列表
            </Button>
            <Button icon={<MessageSquare size={14} />} onClick={onOpenSessions}>
              查看会话
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={group.isFetching} onClick={() => void refresh()}>
              刷新
            </Button>
          </>
        }
      />
      {group.isError ? (
        <ErrorState
          title="资源组加载失败"
          description={userFacingError(group.error)}
          onRetry={() => void group.refetch()}
          className="mb-4"
        />
      ) : null}
      {group.isLoading ? (
        <Panel>
          <PanelBody className="grid min-h-[200px] place-items-center">
            <LoadingState text="正在加载资源组" />
          </PanelBody>
        </Panel>
      ) : null}
      {record ? (
        <>
          {groupHasFailure(record) ? (
            <Alert
              className="mb-4"
              type="warning"
              showIcon
              message="资源组当前未就绪"
              description={groupConditions(record)
                .filter((condition) => condition.status === 'False' && /ready|active/i.test(condition.type))
                .map(groupConditionMessage)
                .join('；')}
            />
          ) : null}
          <Panel className="mb-4">
            <PanelToolbarRow record={record} />
            <PanelBody>
              <Descriptions
                bordered
                size="small"
                column={{ xs: 1, md: 2, xl: 3 }}
                items={groupOverview(record).map((fact, index) => ({
                  key: String(index),
                  label: fact.label,
                  children: fact.value,
                }))}
              />
              {record.spec.description ? (
                <Typography.Paragraph type="secondary" className="mt-3 mb-0">
                  {record.spec.description}
                </Typography.Paragraph>
              ) : null}
            </PanelBody>
          </Panel>
          {groupConditions(record).length ? (
            <Panel className="mb-4">
              <PanelBody>
                <Section title="状态条件">
                  <Table
                    size="small"
                    pagination={false}
                    rowKey={(row) => row.type}
                    dataSource={groupConditions(record)}
                    columns={[
                      { title: '类型', dataIndex: 'type', render: (value: string) => groupConditionTypeLabel(value) },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        render: (_value, row) => {
                          const healthy = groupConditionHealthy(row)
                          return (
                            <StatusBadge
                              tone={healthy === undefined ? (row.status === 'True' ? 'success' : 'danger') : healthy ? 'success' : 'danger'}
                            >
                              {groupConditionStatusLabel(row)}
                            </StatusBadge>
                          )
                        },
                      },
                      { title: '原因', dataIndex: 'reason', render: (value: string) => groupConditionReasonLabel(value) },
                      {
                        title: '消息',
                        dataIndex: 'message',
                        render: (_, row) => {
                          const detail = groupConditionDetail(row)
                          return (
                            <div>
                              <div>{groupConditionMessage(row)}</div>
                              {detail ? <div className="mt-1 text-xs text-ink-weak">控制器原文：{detail}</div> : null}
                            </div>
                          )
                        },
                      },
                    ]}
                  />
                </Section>
              </PanelBody>
            </Panel>
          ) : null}
          <Panel>
            <PanelBody>
              <Section title="成员">
                <MemberList api={api} group={record} onChanged={() => setWatchUntil(Date.now() + 35_000)} />
              </Section>
            </PanelBody>
          </Panel>
        </>
      ) : null}
    </div>
  )
}

/** The phase badge the Vue page carried in its header. */
function PanelToolbarRow({ record }: { record: ResourceGroup }) {
  const phase = record.status?.phase
  return (
    <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
      <Typography.Text type="secondary">阶段</Typography.Text>
      <StatusBadge status={phase} tone={phaseTone[String(phase)]}>
        {groupPhaseLabel(phase)}
      </StatusBadge>
      {record.status?.observedGeneration !== undefined ? (
        <Typography.Text type="secondary">已观测到第 {record.status.observedGeneration} 代</Typography.Text>
      ) : null}
    </div>
  )
}
