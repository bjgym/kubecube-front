import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Table, Typography } from 'antd'
import { ArrowLeft, RefreshCw } from 'lucide-react'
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
import { AgentGrainNotice } from '../GrainNotice'
import { GroupAIEnvironment } from './GroupAIEnvironment'
import { GroupEnvironmentAccess } from './GroupEnvironmentAccess'
import { GroupDefaultScope } from './GroupDefaultScope'
import { GroupExtraPermissions } from './GroupPermissions'
import { GroupSandboxNetwork } from './GroupSandboxNetwork'
import { PermissionSimulator } from './PermissionSimulator'
import { MemberList } from './ResourceGroupsView'
import { SessionsView } from './SessionsView'

const phaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Degraded: 'danger' }

/**
 * A resource group is the place where an AI gets its scope and its connection.
 *
 * The old five-tab centre kept the group's members on one surface and its
 * sessions on another, so "how do I use this group?" required knowing that
 * pressing a group's name jumped to a different tab with a preselected group.
 * This page now keeps the workflow together: what the group is, who is in it,
 * and the sessions that turn it into a working AI connection.
 */
export function ResourceGroupDetailView({
  api,
  namespace,
  name,
  cluster,
  scopeNamespaces,
  restricted = false,
  ctx,
  onBack,
}: {
  api: AgentApi
  namespace: string
  name: string
  /** The workspace cluster the page was opened in; the group's own cluster wins once read. */
  cluster?: string
  /** Namespaces the workspace scope can currently reach; passed to the authorization pickers. */
  scopeNamespaces?: string[]
  /** A namespace-grain workspace: only readonly sessions and declared members are available. */
  restricted?: boolean
  ctx?: Context
  onBack: () => void
}) {
  const queryClient = useQueryClient()
  const [watchUntil, setWatchUntil] = useState(0)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const routeCluster = cluster || ''
  const group = useQuery({
    queryKey: ['agent', 'group', routeCluster, namespace, name],
    queryFn: () => api.getResourceGroup(namespace, name, routeCluster),
    enabled: Boolean(namespace && name),
    refetchInterval: () => (Date.now() < watchUntil ? 3000 : false),
  })
  const record = group.data as ResourceGroup | undefined
  const groupCluster = record?.spec.cluster || routeCluster
  const titleText = (record?.spec.displayName || record?.metadata.name || name).trim()
  const rawDescription = (record?.spec.description || '').trim()
  const descriptionText = rawDescription && rawDescription !== titleText && rawDescription !== name ? rawDescription : ''
  const refresh = async () => {
    await Promise.all([
      group.refetch(),
      // Members, sessions and authorizations are separate reads; refreshing the
      // page refreshes every query it displays.
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', groupCluster, namespace, name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'permissions', namespace] }),
    ])
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['智能体申请中心', '资源组']}
        title={record?.spec.displayName || record?.metadata.name || name}
        description={
          record
            ? restricted
              ? '先添加组成员，再创建只读会话并接入 AI；读取范围由组成员决定。'
              : '先添加组成员，再创建会话并接入 AI；额外读取范围在对应会话中追加。'
            : '查看资源组的状态、成员、AI 会话与接入配置。'
        }
        actions={
          <>
            <Button icon={<ArrowLeft size={14} />} onClick={onBack}>
              返回列表
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={group.isFetching} onClick={() => void refresh()}>
              刷新
            </Button>
          </>
        }
      />
      {restricted ? <AgentGrainNotice cluster={groupCluster} namespace={record?.metadata.namespace || namespace} /> : null}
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
              title="资源组还没有就绪"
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
                items={groupOverview(record, restricted).map((fact, index) => ({
                  key: String(index),
                  label: fact.label,
                  children: fact.value,
                }))}
              />
              {descriptionText ? (
                <Typography.Paragraph type="secondary" className="mt-3 mb-0">
                  {descriptionText}
                </Typography.Paragraph>
              ) : null}
            </PanelBody>
          </Panel>
          <GroupAIEnvironment group={record} cluster={groupCluster} restricted={restricted} />
          <GroupEnvironmentAccess group={record} cluster={groupCluster} />
          {advancedOpen ? (
            <>
              {!restricted ? (
                <GroupExtraPermissions api={api} group={record} cluster={groupCluster} scopeNamespaces={scopeNamespaces} ctx={ctx} />
              ) : null}
              {!restricted ? <PermissionSimulator api={api} group={record} cluster={groupCluster} /> : null}
              {!restricted ? <GroupSandboxNetwork api={api} group={record} cluster={groupCluster} /> : null}
              <Panel className="mb-4" data-test="group-members">
                <PanelBody>
                  <Section
                    title="组成员"
                    description="AI 只能读取这里列出的对象及其下级对象。点击「添加成员」把一个已有对象加入组；它的下级对象会自动纳入，无需逐个添加。"
                  >
                    {!restricted ? <GroupDefaultScope api={api} group={record} /> : null}
                    <MemberList
                      api={api}
                      group={record}
                      cluster={groupCluster}
                      showHint={false}
                      onChanged={() => setWatchUntil(Date.now() + 35_000)}
                    />
                  </Section>
                </PanelBody>
              </Panel>
              <div className="mb-4">
                <SessionsView
                  key={record.metadata.uid || `${groupCluster}/${record.metadata.name}`}
                  api={api}
                  group={record}
                  cluster={groupCluster}
                  scopeNamespaces={scopeNamespaces}
                  restricted={restricted}
                  ctx={ctx}
                />
              </div>
              {groupConditions(record).length ? (
                <Panel>
                  <PanelBody>
                    <Section title="状态条件" description="资源组控制器写入的排障信息；组未就绪时先看这里。">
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
                                  tone={
                                    healthy === undefined ? (row.status === 'True' ? 'success' : 'danger') : healthy ? 'success' : 'danger'
                                  }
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
            </>
          ) : null}
          <Panel className="mb-4">
            <PanelBody>
              <Section
                title="高级配置"
                description="会话、组成员、授权、沙箱网络与状态条件，供技术人员使用；一般配置只需要上方的 AI 工作环境与智能体环境接入。"
              >
                <Button onClick={() => setAdvancedOpen((value) => !value)}>{advancedOpen ? '收起高级配置' : '展开高级配置'}</Button>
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
      <Typography.Text type="secondary">状态</Typography.Text>
      <StatusBadge status={phase} tone={phaseTone[String(phase)]}>
        {groupPhaseLabel(phase)}
      </StatusBadge>
      {record.status?.observedGeneration !== undefined ? (
        <Typography.Text type="secondary">已观测到第 {record.status.observedGeneration} 代</Typography.Text>
      ) : null}
    </div>
  )
}
