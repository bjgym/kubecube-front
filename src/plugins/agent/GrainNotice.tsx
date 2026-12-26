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
  return (
    <Alert
      className="mb-4"
      type="warning"
      showIcon
      data-test="agent-grain-reading-only-notice"
      title="受限工作空间仅支持只读智能体会话"
      description={
        <div>
          <div>
            {cluster ? (
              <>
                当前工作空间 <Typography.Text code>{cluster}</Typography.Text>
                {namespace ? (
                  <>
                    {' / '}
                    <Typography.Text code>{namespace}</Typography.Text>
                  </>
                ) : null}{' '}
                属于命名空间粒度成员（受限）。
              </>
            ) : null}
            不支持 sandbox
            写会话、变更请求、手动追加授权、权限申请和审批；也不支持修改申请、会话审批策略与管理员保护策略。只读会话的读取范围仍由资源组与组默认授权决定。
          </div>
          <div className="mt-1">
            受限工作空间不运行环境锚点，也不能创建环境或绑定、解绑环境锚点；资源组与只读会话仍可使用。侧边栏中的「审批」与「策略」在受限工作空间不可用。这些限制来自受限工作空间本身，不是账号缺少授权。
          </div>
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
 * button gives the reader the one surface grain does offer.
 */
export function AgentGrainUnsupportedTabNotice({
  tab = 'approvals',
  onBackToGroups,
}: {
  tab?: 'approvals' | 'policies' | 'sessions'
  onBackToGroups: () => void
}) {
  const policies = tab === 'policies'
  return (
    <Alert
      className="mb-4"
      type="info"
      showIcon
      data-test="agent-grain-unsupported-tab"
      title={
        tab === 'sessions'
          ? '受限工作空间仅可从资源组创建只读会话'
          : policies
            ? '受限工作空间不支持管理员保护策略'
            : '受限工作空间不支持权限申请与审批'
      }
      description={
        tab === 'sessions'
          ? '请返回资源组，打开目标组后选择「新建只读会话」。此处不提供完整集群的会话管理。'
          : policies
            ? '受限工作空间仅支持资源组与只读智能体会话，不提供管理员保护策略，也不提供修改申请、会话审批策略与审批；侧边栏「策略」仅在完整集群工作空间可用。只读会话的读取范围仍由资源组与组默认授权决定。'
            : '受限工作空间仅支持资源组与只读智能体会话，不提供手动追加授权、权限申请、变更请求与审批；也不提供修改申请、会话审批策略与管理员保护策略；侧边栏「审批」与「策略」仅在完整集群工作空间可用。'
      }
      action={
        <Button size="small" icon={<ArrowLeft size={13} />} data-test="agent-grain-back-to-groups" onClick={onBackToGroups}>
          返回资源组
        </Button>
      }
    />
  )
}
