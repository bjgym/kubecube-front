import { useConsoleDraft } from '@/domain/console-draft'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Table, Typography } from 'antd'
import { ArrowLeft, ChevronDown, ChevronUp, ListTree, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { ErrorState, LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import type { ResourceGroup } from '@/types/agent'
import { MEMBER_LIST_DISPLAY_HINT } from '@/domain/agent-member'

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

type AdvancedTarget = 'advanced' | 'members' | 'conditions'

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
  const [advanced, setAdvanced] = useState<{ target: AdvancedTarget } | null>(() => {
    const focus = new URLSearchParams(ctx?.router?.search || window.location.search).get('focus')
    if (focus === 'members' || focus?.startsWith('member:')) return { target: 'members' }
    return focus === 'conditions' ? { target: 'conditions' } : null
  })
  const reveal = (target: AdvancedTarget) => setAdvanced({ target })
  const routeCluster = cluster || ''
  const group = useQuery({
    queryKey: ['agent', 'group', routeCluster, namespace, name],
    queryFn: () => api.getResourceGroup(namespace, name, routeCluster),
    enabled: Boolean(namespace && name),
    refetchInterval: () => (Date.now() < watchUntil ? 3000 : false),
  })
  const record = group.data as ResourceGroup | undefined
  const groupCluster = record?.spec.cluster || routeCluster
  const groupLoaded = Boolean(record)
  // Scroll once per request, including repeated jumps to the same section, never on a background refresh.
  useEffect(() => {
    if (!advanced || !groupLoaded) return
    const section = document.getElementById('agent-group-' + advanced.target)
    section?.scrollIntoView?.({ block: 'start' })
    if (advanced.target !== 'advanced') section?.focus({ preventScroll: true })
  }, [advanced, groupLoaded])
  const draftScope = { namespace, group: name, cluster: groupCluster }
  const memberDraft = useConsoleDraft('resource_group_member_declare', draftScope)
  useEffect(() => {
    if (!memberDraft) return
    const task = window.setTimeout(() => setAdvanced({ target: 'members' }), 0)
    return () => window.clearTimeout(task)
  }, [memberDraft])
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
                <div className="flex flex-wrap gap-2">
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
          <Panel id="agent-group-advanced" className="mb-4 scroll-mt-4">
            <PanelToolbar
              className="!border-b-0"
              start={
                <>
                  <SectionTitle>高级配置</SectionTitle>
                  <span className="text-xs text-ink-weak">{restricted ? '组成员与状态条件' : '授权、模板、沙箱网络、组成员与状态'}</span>
                </>
              }
              end={
                <>
                  <Button type="text" className="!px-1" icon={<ListTree size={15} />} onClick={() => reveal('members')}>
                    定位组成员
                  </Button>
                  <Button
                    className="!px-2.5"
                    aria-label={advanced ? '收起高级配置' : '展开高级配置'}
                    aria-expanded={Boolean(advanced)}
                    aria-controls="agent-group-advanced-content"
                    icon={advanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    onClick={() => (advanced ? setAdvanced(null) : reveal('advanced'))}
                  >
                    {advanced ? '收起' : '展开'}
                  </Button>
                </>
              }
            />
          </Panel>
          <div id="agent-group-advanced-content" hidden={!advanced}>
            {advanced ? (
              <>
                {!restricted ? (
                  <GroupExtraPermissions api={api} group={record} cluster={groupCluster} scopeNamespaces={scopeNamespaces} ctx={ctx} />
                ) : null}
                {!restricted ? <PermissionSimulator api={api} group={record} cluster={groupCluster} /> : null}
                {!restricted ? <GroupTemplatePolicy api={api} group={record} cluster={groupCluster} /> : null}
                {!restricted ? <GroupSandboxNetwork api={api} group={record} cluster={groupCluster} /> : null}
                <div id="agent-group-members" className="scroll-mt-4" tabIndex={-1}>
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
                  <div id="agent-group-conditions" className="scroll-mt-4" tabIndex={-1}>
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
          </div>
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
