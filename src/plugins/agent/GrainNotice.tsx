import { Alert, Button, Typography } from 'antd'
import { ArrowLeft } from 'lucide-react'
import type { AgentTab } from '@/domain/agent-navigation'

/**
 * The standing notice of a namespace-grain workspace.
 *
 * A grain workspace supports resource groups, declared members and readonly
 * sessions only. The centre stays usable for those; the notice names what is
 * not available and says the limit comes from the workspace rather than from a
 * missing permission, so an operator does not go looking for an authorization
 * that would change nothing.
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
            不支持 sandbox 写会话、变更请求、手动授权、权限申请和审批；只读会话的读取范围仍由资源组与组默认授权决定。
          </div>
          <div className="mt-1">
            资源组、组成员与只读会话可正常使用；「授权」与「审批」页签在受限工作空间不可用。这些限制来自受限工作空间本身，不是账号缺少授权。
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
export function AgentGrainUnsupportedTabNotice({ tab, onBackToGroups }: { tab: AgentTab; onBackToGroups: () => void }) {
  const title = tab === 'permissions' ? '受限工作空间不支持授权与权限申请' : '受限工作空间不支持权限申请与审批'
  return (
    <Alert
      className="mb-4"
      type="info"
      showIcon
      data-test="agent-grain-unsupported-tab"
      title={title}
      description="受限工作空间仅支持资源组、组成员与只读智能体会话，不提供手动授权、权限申请、变更请求与审批；「授权」与「审批」页签仅在完整集群工作空间可用。"
      action={
        <Button size="small" icon={<ArrowLeft size={13} />} data-test="agent-grain-back-to-groups" onClick={onBackToGroups}>
          返回资源组
        </Button>
      }
    />
  )
}
