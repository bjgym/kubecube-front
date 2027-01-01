import { type ReactNode, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Spin } from 'antd'
import { FileText } from 'lucide-react'
import type { AgentApi } from '@/api/agent'
import { compatibleApproval, SESSION_APPROVAL_ACTION_LABELS, SESSION_APPROVAL_OPERATION_LABELS } from '@/domain/agent-session-unified'
import { useMessage } from '@/shell/i18n/messages'

interface Props {
  children: ReactNode
  viewer: string
  api: AgentApi
  tenant: string
  project: string
  roles?: { platformAdmin?: boolean; tenantAdmin?: boolean; projectAdmin?: boolean }
}

export function SessionPolicyDetails({ viewer, api, tenant, project, roles, children }: Props) {
  const msg = useMessage()
  const [open, setOpen] = useState(false)
  const visible = roles?.platformAdmin || roles?.tenantAdmin || roles?.projectAdmin
  const query = useQuery({
    queryKey: ['agent', 'modification-policies', viewer],
    queryFn: () => api.listModificationPolicies(),
    enabled: Boolean(visible && open),
    retry: false,
  })
  if (!visible) return <>{children}</>
  const policies = query.data?.items.filter(
    ({ spec }) =>
      (spec.scope === 'platform' && roles?.platformAdmin) ||
      (spec.scope === 'tenant' && roles?.tenantAdmin && tenant && spec.tenant === tenant) ||
      (spec.scope === 'project' && roles?.projectAdmin && project && spec.project === project && (!spec.tenant || spec.tenant === tenant)),
  )
  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Button
          size="small"
          type="link"
          icon={<FileText size={14} />}
          data-test="wizard-policy-details"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? msg('收起管理员策略') : msg('查看管理员策略')}
        </Button>
      </div>
      {open && (
        <div data-test="wizard-policy-list" className="grid gap-2 rounded-lg border border-line-soft p-3 text-sm">
          <span className="text-xs text-ink-weak">{msg('仅展示当前范围内你可管理的策略。实际权限以服务端判定为准。')}</span>
          {query.isLoading ? (
            <Spin />
          ) : query.isError ? (
            <Button onClick={() => void query.refetch()}>{msg('策略加载失败，重试')}</Button>
          ) : !policies?.length ? (
            msg('当前范围内没有可查看的策略')
          ) : (
            policies.map(({ metadata, spec }) => (
              <div key={metadata.name} className="grid gap-1 break-all border-t border-line-soft pt-2">
                <strong>
                  {spec.scope === 'platform'
                    ? msg('平台')
                    : spec.scope === 'tenant'
                      ? msg('租户') + ' · ' + tenant
                      : msg('项目') + ' · ' + project}
                  · {metadata.name}
                </strong>
                <div>
                  {msg('默认审批')} ·{' '}
                  {spec.defaultAction === 'Reject' ? msg('立即拒绝') : SESSION_APPROVAL_ACTION_LABELS[spec.defaultAction || 'Manual']} ·
                  {msg('决策时限')} · {spec.decisionTimeout || msg('15 分钟')}
                </div>
                {spec.kindRules?.map((rule, i) => (
                  <div key={i}>
                    {rule.kind} · {rule.operations?.map((op) => SESSION_APPROVAL_OPERATION_LABELS[op] || op).join('、') || msg('全部操作')}{' '}
                    · {SESSION_APPROVAL_ACTION_LABELS[compatibleApproval(rule.action, rule.kind)]}
                  </div>
                ))}
                {spec.resourceRules?.map((rule, i) => (
                  <div key={i}>
                    {rule.kind} / {rule.name} · UID {rule.uid} ·{' '}
                    {rule.operations?.map((op) => SESSION_APPROVAL_OPERATION_LABELS[op] || op).join('、') || msg('全部操作')} ·{' '}
                    {SESSION_APPROVAL_ACTION_LABELS[compatibleApproval(rule.action, rule.kind)]}
                  </div>
                ))}
                {Boolean(spec.allowedTools?.length) && (
                  <div>
                    {msg('允许的修改工具')} · {spec.allowedTools?.join('、')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
