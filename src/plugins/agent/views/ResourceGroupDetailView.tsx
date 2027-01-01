import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Button, Descriptions, Modal, Tooltip } from 'antd'
import { ArrowLeft, ChevronRight, Info, ShieldCheck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AgentApi } from '@/api/agent'
import type { ResourceGroup } from '@/types/agent'
import {
  groupConditionDetail,
  groupConditionHealthy,
  groupConditionMessage,
  groupConditionReasonLabel,
  groupConditionStatusLabel,
  groupConditionTypeLabel,
  groupConditions,
  groupOverview,
  groupStatus,
  groupTitle,
} from '@/domain/agent-group'
import { baselinePermissionForGroup, groupGrantsForGroup } from '@/domain/agent-permission'
import { groupApprovalAction, SESSION_APPROVAL_ACTION_LABELS, SESSION_APPROVAL_OPERATION_LABELS } from '@/domain/agent-session-unified'
import { StatusBadge } from '@/shell/components/feedback'
import { formatDate } from '@/utils/format'
import { useAgentPermissions } from '../use-permissions'
import { GroupAccessPolicy, groupReadSummary } from './GroupAccessPolicy'
import { baselineStatus } from './GroupDefaultScope'
import { GroupExtraPermissions } from './GroupPermissions'
import { GroupSandboxNetwork } from './GroupSandboxNetwork'
import { GroupTemplatePolicy } from './GroupTemplatePolicy'
import { PermissionSimulator } from './PermissionSimulator'
import { MemberList } from './GroupResources'
import { GroupManagement } from './GroupManagement'

interface DetailProps {
  api: AgentApi
  ctx: Context
  record: ResourceGroup
  cluster: string
  restricted: boolean
  scopeNamespaces: string[]
  focus: string | null
  onChanged: () => void
  onDeleted: () => void
  clearFocus: () => void
}

function RuleSection({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="group-rule-section" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary data-test={'rule-' + id}>
        <ChevronRight size={15} className="text-ink-weak" aria-hidden />
        {label}
      </summary>
      {open ? children : null}
    </details>
  )
}

function GroupRules({ api, record, cluster, restricted, scopeNamespaces, ctx }: DetailProps) {
  const msg = useMessage()

  const target = { api, group: record, cluster }
  return (
    <div className="mt-4 min-w-0" data-test="group-rules">
      <GroupAccessPolicy {...target} restricted={restricted} />
      {!restricted ? (
        <>
          <RuleSection id="extra" label={msg('全组额外授权')}>
            <GroupExtraPermissions {...target} scopeNamespaces={scopeNamespaces} ctx={ctx} />
            <RuleSection id="simulator" label={msg('模拟授权匹配（仅供参考）')}>
              <PermissionSimulator {...target} />
            </RuleSection>
          </RuleSection>
          <RuleSection id="templates" label={msg('环境与中间件模板')}>
            <GroupTemplatePolicy {...target} />
          </RuleSection>
          <RuleSection id="network" label={msg('沙箱网络')}>
            <GroupSandboxNetwork {...target} />
          </RuleSection>
        </>
      ) : null}
    </div>
  )
}

function RuleSummary({ api, record, restricted }: DetailProps) {
  const msg = useMessage()

  const permissions = useAgentPermissions(api, record.metadata.namespace || '', !restricted, { silent: true })
  const items = permissions.data?.items ?? []
  const grants = groupGrantsForGroup(items, record).filter((item) => item.status?.phase === 'Active')
  const baseline = baselineStatus(baselinePermissionForGroup(items, record))
  const limits = (record.spec.operationLimits || []).filter((limit) => limit.action !== 'Auto')
  const operations: Record<string, string> = SESSION_APPROVAL_OPERATION_LABELS
  const summary = limits.slice(0, 2).map((limit) => {
    const op = operations[limit.operation] || limit.operation
    const action = groupApprovalAction(limit.operation, limit.action)
    return action === 'Deny' ? msg('禁止') + op : op + msg('需') + SESSION_APPROVAL_ACTION_LABELS[action]
  })
  return (
    <div className="my-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md bg-lane px-3 py-2.5 text-xs" data-test="group-rule-summary">
      <span>
        <span className="mr-2 text-ink-weak">{msg('默认读取策略')}</span>
        {groupReadSummary(record)}
      </span>
      {!restricted && permissions.isSuccess && baseline !== '已启用' ? (
        <span>
          {msg('默认授权')} {msg(baseline)}
        </span>
      ) : null}
      {limits.length ? (
        <span>
          {summary.join(' · ')}
          {limits.length > 2 ? ' ' + msg('等') + ' ' + limits.length + (' ' + msg('条限制')) : ''}
        </span>
      ) : null}
      {!restricted && permissions.isSuccess && grants.length ? (
        <span>
          {msg('生效中额外授权')} {grants.length} {msg('条')}
        </span>
      ) : null}
      {!restricted && permissions.isError ? <span>{msg('授权状态读取失败')}</span> : null}
    </div>
  )
}

function GroupInfo({ record, restricted, onClose }: { record: ResourceGroup; restricted: boolean; onClose: () => void }) {
  const msg = useMessage()

  const conditions = groupConditions(record)
  const facts = [...groupOverview(record, restricted), { label: msg('创建时间'), value: formatDate(record.metadata.creationTimestamp) }]
  if (record.status?.observedGeneration !== undefined)
    facts.push({ label: msg('已观测代数'), value: String(record.status.observedGeneration) })
  return (
    <Modal open title={msg('资源组信息')} footer={null} width={780} onCancel={onClose}>
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, md: 2 }}
        items={facts.map(({ label, value }) => ({ key: label, label, children: value }))}
      />
      {record.spec.description ? <div className="mt-3 text-ink-weak [overflow-wrap:anywhere]">{record.spec.description}</div> : null}
      {conditions.length ? <h3 className="mt-4 mb-2 font-semibold">{msg('状态条件')}</h3> : null}
      {conditions.map((row) => (
        <div key={row.type} className="border-t border-line-soft py-2 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={groupConditionHealthy(row) === false ? 'danger' : groupConditionHealthy(row) ? 'success' : 'neutral'}>
              {groupConditionStatusLabel(row)}
            </StatusBadge>
            {groupConditionTypeLabel(row.type)} ·{' '}
            {row.reason === 'NoMembers' && record.spec.helmBindings?.length
              ? msg('尚无直接成员（NoMembers）')
              : groupConditionReasonLabel(row.reason)}
          </div>
          <div className="mt-1 text-xs text-ink-weak">
            {row.reason === 'NoMembers' && record.spec.helmBindings?.length
              ? msg('当前仅关联了 Helm Release。控制器单独统计直接加入和自动纳入的资源。')
              : groupConditionMessage(row)}
          </div>
          {groupConditionDetail(row) ? <div className="text-xs">{groupConditionDetail(row)}</div> : null}
        </div>
      ))}
    </Modal>
  )
}

export function ResourceGroupDetailView(props: DetailProps) {
  const msg = useMessage()

  const { record, api, cluster, restricted, focus, onChanged, onDeleted, clearFocus } = props
  const { name, namespace = '' } = record.metadata
  const [info, setInfo] = useState(focus === 'conditions')
  const [showRules, setRules] = useState(false)
  const status = groupStatus(record)
  const findings = groupConditions(record).filter((row) => groupConditionHealthy(row) === false && row.reason !== 'NoMembers')
  const details = findings.map(groupConditionDetail).filter(Boolean)
  const warning = details.length ? details.join(msg('、')) : findings.map(groupConditionMessage).join(msg('；'))
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-xl font-semibold text-ink">{groupTitle(record)}</h1>
            <span className="resource-group-status text-xs" data-test="group-status" data-phase={status.phase} data-tone={status.tone}>
              {status.label}
            </span>
            <Tooltip title={msg('资源组信息与状态')}>
              <Button
                aria-label={msg('资源组信息与状态')}
                data-test="group-info"
                size="small"
                type="text"
                icon={<Info size={15} />}
                onClick={() => setInfo(true)}
              />
            </Tooltip>
          </div>
          <div className="mt-1 text-xs text-ink-weak">
            {cluster} / {namespace}
            {groupTitle(record) !== name ? ' / ' + name : ''}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {showRules ? (
            <Button
              icon={<ArrowLeft size={14} />}
              data-test="back-to-resources"
              onClick={() => {
                setRules(false)
              }}
            >
              {msg('返回资源')}
            </Button>
          ) : (
            <Button icon={<ShieldCheck size={15} />} data-test="open-group-rules" onClick={() => setRules(true)}>
              {msg('组规则')}
            </Button>
          )}
          <GroupManagement {...{ api, cluster, restricted, onDeleted }} group={record} />
        </div>
      </div>
      {warning ? (
        <Alert
          className="mt-3"
          showIcon
          type="warning"
          title={msg('资源组状态异常')}
          description={warning}
          action={
            <Button size="small" onClick={() => setInfo(true)}>
              {msg('查看原因')}
            </Button>
          }
        />
      ) : null}
      {showRules ? (
        <GroupRules {...props} />
      ) : (
        <>
          <RuleSummary {...props} />
          <div data-test="group-members">
            <MemberList
              api={api}
              group={record}
              cluster={cluster}
              restricted={restricted}
              onChanged={onChanged}
              helmOnOpen={focus === 'helm'}
              addOnOpen={focus === 'add'}
              onAddOpened={clearFocus}
            />
          </div>
        </>
      )}
      {info ? (
        <GroupInfo
          record={record}
          restricted={restricted}
          onClose={() => {
            setInfo(false)
            if (focus === 'conditions') clearFocus()
          }}
        />
      ) : null}
    </>
  )
}
