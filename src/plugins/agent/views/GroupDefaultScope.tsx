import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Popconfirm, message } from 'antd'
import { useEffect } from 'react'
import type { AgentApi } from '@/api/agent'
import { baselinePermissionForGroup, isPausedBaseline } from '@/domain/agent-permission'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import type { AgentPermission, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { agentPermissionsQueryKey, useAgentPermissions } from '../use-permissions'

/** The controller also revokes an idle baseline. Only a manual pause needs a restore. */
export function baselineStatus(baseline?: AgentPermission) {
  if (!baseline) return '随会话生效'
  if (isPausedBaseline(baseline)) return '已暂停'
  switch (baseline.status?.phase) {
    case 'Revoked':
      return '随会话生效'
    case 'Pending':
      return '等待生效'
    case 'Expired':
      return '已过期'
    default:
      return '已启用'
  }
}

/** Pausing the baseline leaves both the group's policy and any extra grants intact. */
export function GroupDefaultScope({ api, group }: { api: AgentApi; group: ResourceGroup }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace)
  const baseline = baselinePermissionForGroup(permissions.data?.items ?? [], group)
  const status = permissions.isLoading ? '读取中' : permissions.isError ? '读取失败' : baselineStatus(baseline)
  const paused = status === '已暂停'
  const active = status === '已启用'
  const tone = permissions.isError || paused || status === '已过期' ? 'danger' : active ? 'success' : 'neutral'
  const write = useAgentAccess({
    cluster: baseline?.spec.cluster || group.spec.cluster,
    namespace,
    resource: 'agentpermissions',
    subresource: 'status',
    verb: 'update',
    enabled: active || paused,
  })
  const update = useMutation({
    mutationFn: ({ name, restore }: { name: string; restore: boolean }) =>
      restore ? api.restoreAgentPermission(namespace, name) : api.revokeAgentPermission(namespace, name),
    onSuccess: async (_, { restore }) => {
      void message.success(restore ? msg('已解除组默认读取暂停') : msg('组默认读取已暂停'))
      await queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  // Restore only clears the pause annotation. The controller writes Active
  // later, and may keep the baseline idle if the group has no active sessions.
  const restored = update.isSuccess && update.variables.restore
  const { refetch } = permissions
  useEffect(() => {
    if (!restored || status !== '随会话生效') return
    const timers = [2000, 10000, 30000].map((ms) => window.setTimeout(() => void refetch({ cancelRefetch: false }), ms))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [refetch, restored, status])
  const disabled = write.data === false || write.isLoading || update.isPending
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2" data-test="group-default-read-scope">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span>{msg('组默认读取授权')}</span>
        <StatusBadge tone={tone}>{msg(status)}</StatusBadge>
        {permissions.isError ? (
          <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">{userFacingError(permissions.error)}</span>
        ) : null}
        {(active || paused) && write.data === false ? <span className="text-xs text-ink-weak">{msg('没有修改默认授权的权限')}</span> : null}
      </div>
      {permissions.isError ? (
        <Button size="small" loading={permissions.isFetching} onClick={() => void permissions.refetch()}>
          {msg('重试')}
        </Button>
      ) : baseline && (active || paused) ? (
        <Popconfirm
          title={paused ? msg('恢复组默认读取？') : msg('暂停组默认读取？')}
          description={
            paused
              ? msg('恢复后，{{0}} 的会话将按组内读取策略申请访问。', group.metadata.name)
              : msg('暂停后，{{0}} 的会话失去默认授权。额外授权仍然生效。', group.metadata.name)
          }
          okText={paused ? msg('恢复') : msg('暂停')}
          okButtonProps={{ danger: !paused }}
          cancelText={msg('取消')}
          disabled={disabled}
          onConfirm={() => update.mutate({ name: baseline.metadata.name, restore: paused })}
        >
          <Button
            size="small"
            danger={!paused}
            loading={update.isPending}
            disabled={disabled}
            data-test={paused ? 'restore-group-default' : 'pause-group-default'}
          >
            {paused ? msg('恢复读取') : msg('暂停读取')}
          </Button>
        </Popconfirm>
      ) : null}
    </div>
  )
}
