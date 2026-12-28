import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Typography } from 'antd'
import { ArrowLeft } from 'lucide-react'

/**
 * The standing notice of a namespace-grain workspace.
 *
 * A grain workspace supports resource groups and readonly sessions only. It
 * runs no environment anchor CRD, so creating environments and binding their
 * anchors are refused too. The notice names what is not available and says the
 * limit comes from the workspace rather than from a missing permission, so an
 * operator does not go looking for an authorization that would change nothing.
 */
export function AgentGrainNotice({ cluster, namespace }: { cluster?: string; namespace?: string }) {
  const msg = useMessage()

  return (
    <Alert
      className="!mb-4 [overflow-wrap:anywhere]"
      type="warning"
      showIcon
      data-test="agent-grain-reading-only-notice"
      title={msg('受限工作空间仅支持只读智能体会话')}
      description={
        <div>
          <div>
            {cluster ? (
              <>
                {msg('当前工作空间')} <Typography.Text code>{cluster}</Typography.Text>
                {namespace ? (
                  <>
                    {' / '}
                    <Typography.Text code>{namespace}</Typography.Text>
                  </>
                ) : null}{' '}
                {msg('属于命名空间粒度成员（受限）。')}
              </>
            ) : null}
            {msg('不支持 sandbox 写会话、变更请求、手动追加授权、权限申请和审批，也不能创建环境或绑定、解绑环境锚点。')}
          </div>
          <div className="mt-1">{msg('这些限制来自工作空间，不是账号缺少授权。只读会话的读取范围仍由资源组与组默认授权决定。')}</div>
        </div>
      }
    />
  )
}

/**
 * The answer to a bookmark for a tab a grain workspace does not have.
 *
 * The notice replaces the view rather than sitting above it, so the URL never
 * triggers a permission or approval read the backend would refuse, and the
 * button gives the reader the group list.
 */
export function AgentGrainUnsupportedTabNotice({
  tab = 'approvals',
  onBackToGroups,
}: {
  tab?: 'approvals' | 'policies'
  onBackToGroups: () => void
}) {
  const msg = useMessage()

  const policies = tab === 'policies'
  return (
    <Alert
      type="info"
      showIcon
      data-test="agent-grain-unsupported-tab"
      title={policies ? msg('受限工作空间不支持管理员保护策略') : msg('受限工作空间不支持权限申请与审批')}
      description={
        <>
          {policies
            ? msg('当前工作空间不提供管理员保护策略或会话审批策略。只读会话的读取范围由资源组与组默认授权决定。')
            : msg('当前工作空间不提供手动追加授权、权限申请、变更请求与审批。请切换到完整集群工作空间处理申请。')}
          <div className="mt-3">
            <Button icon={<ArrowLeft size={14} />} data-test="agent-grain-back-to-groups" onClick={onBackToGroups}>
              {msg('返回资源组')}
            </Button>
          </div>
        </>
      }
    />
  )
}
