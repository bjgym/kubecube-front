import { useConsoleDraft } from '@/domain/console-draft'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Table, Tooltip, Typography } from 'antd'
import { ArrowLeft, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { ErrorState, LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import { useFeatureState } from '@/shell/feature-service'
import { agentEnvGroupLinkQuery } from '@/domain/agent-environment'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import type { ResourceGroup } from '@/types/agent'
import { MEMBER_LIST_DISPLAY_HINT } from '@/domain/agent-member'

/**
 * The AI working environment console for one resource group.
 *
 * The link carries the group's location and never its UID: the console reads the
 * group again with the current account's own credential and uses the UID the
 * server answers, so writing a UID into a URL can never authorize anything.
 */
const AGENTENV_AI_PATH = '/control/agentenv/ai-environments'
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
  groupStatus,
} from '@/domain/agent-group'
import { userFacingError } from '../../shared'
import { AgentGrainNotice } from '../GrainNotice'
import { GroupAccessPolicy } from './GroupAccessPolicy'
import { GroupDefaultScope } from './GroupDefaultScope'
import { GroupExtraPermissions } from './GroupPermissions'
import { GroupSandboxNetwork } from './GroupSandboxNetwork'
import { GroupTemplatePolicy } from './GroupTemplatePolicy'
import { PermissionSimulator } from './PermissionSimulator'
import { MemberList } from './ResourceGroupsView'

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
  /** Namespace-grain workspaces cannot host environment anchors. */
  restricted?: boolean
  ctx?: Context
  onBack: () => void
}) {
  const queryClient = useQueryClient()
  const [watchUntil, setWatchUntil] = useState(0)
  const [focus, setFocus] = useState(() => new URLSearchParams(ctx?.router?.search || window.location.search).get('focus') || '')
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(focus))
  const reveal = (target: string) => {
    setAdvancedOpen(true)
    setFocus(target)
    window.requestAnimationFrame(() => document.getElementById('agent-group-' + target)?.scrollIntoView?.({ block: 'start' }))
  }
  const routeCluster = cluster || ''
  const group = useQuery({
    queryKey: ['agent', 'group', routeCluster, namespace, name],
    queryFn: () => api.getResourceGroup(namespace, name, routeCluster),
    enabled: Boolean(namespace && name),
    refetchInterval: () => (Date.now() < watchUntil ? 3000 : false),
  })
  const record = group.data as ResourceGroup | undefined
  const groupCluster = record?.spec.cluster || routeCluster
  useEffect(() => {
    if (!advancedOpen || !record || !focus) return
    const target = focus.startsWith('member:') ? 'members' : focus
    document.getElementById('agent-group-' + target)?.scrollIntoView?.({ block: 'start' })
  }, [advancedOpen, record, focus])
  const draftScope = { namespace, group: name, cluster: groupCluster }
  const memberDraft = useConsoleDraft('resource_group_member_declare', draftScope)
  useEffect(() => {
    if (!memberDraft) return
    const task = window.setTimeout(() => {
      setAdvancedOpen(true)
      setFocus('members')
    }, 0)
    return () => window.clearTimeout(task)
  }, [memberDraft])
  const features = useFeatureState()
  // The AI working environment console is an optional component, and it is only
  // offered where the console can actually be opened: the agentenv feature must
  // be on, the page must pass the same policy the standalone page uses, and the
  // group's location has to be known. Everything else stays a plain group page.
  const aiWorkbenchEnabled = Boolean(features.features.agentenv)
  const titleText = (record?.spec.displayName || record?.metadata.name || name).trim()
  const rawDescription = (record?.spec.description || '').trim()
  const descriptionText = rawDescription && rawDescription !== titleText && rawDescription !== name ? rawDescription : ''
  const refresh = async () => {
    await Promise.all([
      group.refetch(),
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', groupCluster, namespace, name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'permissions', namespace] }),
    ])
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['智能体申请中心', '资源组']}
        title={record?.spec.displayName || record?.metadata.name || name}
        description={
          restricted
            ? '管理组成员和状态。受限工作空间支持 Kubernetes 资源和自定义资源，不能绑定环境锚点。'
            : '管理组成员、权限上限和网络策略，查看资源组状态。'
        }
        actions={
          <>
            <Button icon={<ArrowLeft size={14} />} onClick={onBack}>
              返回列表
            </Button>
            {aiWorkbenchEnabled && record ? (
              <Tooltip title="打开为这个应用准备的 AI 工作环境；进入后只读取本应用，不会列出其他租户的资源组。">
                <Button
                  type="primary"
                  icon={<Sparkles size={14} />}
                  onClick={() => {
                    // Only the group's location travels. The console reads the
                    // group with the current account and takes the server's UID.
                    const link = {
                      cluster: groupCluster || record.spec.cluster || '',
                      namespace: record.metadata.namespace || namespace,
                      name: record.metadata.name || name,
                    }
                    void ctx?.router.navigate(`${AGENTENV_AI_PATH}?${agentEnvGroupLinkQuery(link)}`)
                  }}
                >
                  打开 AI 工作台
                </Button>
              </Tooltip>
            ) : null}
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
              action={
                <div className="flex flex-wrap">
                  <Button onClick={() => reveal('members')}>检查成员</Button>
                  {groupConditions(record).length ? <Button onClick={() => reveal('conditions')}>查看原因</Button> : null}
                </div>
              }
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
          <GroupAccessPolicy api={api} group={record} cluster={groupCluster} restricted={restricted} />
          {advancedOpen || memberDraft ? (
            <>
              {!restricted ? (
                <GroupExtraPermissions api={api} group={record} cluster={groupCluster} scopeNamespaces={scopeNamespaces} ctx={ctx} />
              ) : null}
              {!restricted ? <PermissionSimulator api={api} group={record} cluster={groupCluster} /> : null}
              {!restricted ? <GroupTemplatePolicy api={api} group={record} cluster={groupCluster} /> : null}
              {!restricted ? <GroupSandboxNetwork api={api} group={record} cluster={groupCluster} /> : null}
              <div id="agent-group-members">
                <Panel className="mb-4" data-test="group-members">
                  <PanelBody>
                    <Section
                      title="组成员"

                      description={`AI 只能读取这里列出的对象及其下级对象。点击「添加成员」把已有的环境锚点、Kubernetes 资源或自定义资源加入本组；任何成员的下级对象都会随上级自动纳入。${MEMBER_LIST_DISPLAY_HINT}`}
                    >
                      {!restricted ? <GroupDefaultScope api={api} group={record} /> : null}
                      <MemberList
                        api={api}
                        group={record}
                        cluster={groupCluster}
                        restricted={restricted}
                        showHint={false}
                        onChanged={() => setWatchUntil(Date.now() + 35_000)}
                      />
                    </Section>
                  </PanelBody>
                </Panel>
              </div>
              {groupConditions(record).length ? (
                <div id="agent-group-conditions">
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
                                      healthy === undefined
                                        ? row.status === 'True'
                                          ? 'success'
                                          : 'danger'
                                        : healthy
                                          ? 'success'
                                          : 'danger'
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
                </div>
              ) : null}
            </>
          ) : null}
          <Panel className="mb-4">
            <PanelBody>
              <Section title="高级配置" description={restricted ? '查看组成员与状态条件。' : '管理组成员、授权和沙箱网络，查看状态条件。'}>
                <Button onClick={() => reveal('members')}>定位组成员</Button>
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
  const status = groupStatus(record)
  return (
    <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
      <Typography.Text type="secondary">状态</Typography.Text>
      <span className="inline-flex" data-test="group-status" data-phase={status.phase} data-tone={status.tone}>
        <StatusBadge status={status.phase} tone={status.tone}>
          {status.label}
        </StatusBadge>
      </span>
      {record.status?.observedGeneration !== undefined ? (
        <Typography.Text type="secondary">已观测到第 {record.status.observedGeneration} 代</Typography.Text>
      ) : null}
    </div>
  )
}
