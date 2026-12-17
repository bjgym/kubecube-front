import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Popconfirm, Typography, message } from 'antd'
import type { AgentApi } from '@/api/agent'
import { baselinePermissionForGroup, isPausedBaseline } from '@/domain/agent-permission'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import type { ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { agentPermissionsQueryKey, useAgentPermissions } from '../use-permissions'

/**
 * A resource group's default read scope: the baseline authorization a
 * controller materializes while the group has sessions.
 *
 * The baseline is not an extra grant the operator has to create. It lives here
 * with the group so the group page shows both halves of the default: who is in
 * the group and whether the group's sessions may read them.
 */
export function GroupDefaultScope({ api, group, restricted = false }: { api: AgentApi; group: ResourceGroup; restricted?: boolean }) {
  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace, !restricted)
  const baseline = baselinePermissionForGroup(permissions.data?.items ?? [], group)
  const paused = Boolean(baseline && isPausedBaseline(baseline))
  const invalidate = () => queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })

  const pause = useMutation({
    mutationFn: (name: string) => api.revokeAgentPermission(namespace, name),
    onSuccess: () => {
      void message.success('组默认读取已暂停')
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const restore = useMutation({
    mutationFn: (name: string) => api.restoreAgentPermission(namespace, name),
    onSuccess: () => {
      void message.success('组默认读取已恢复')
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const tone = permissions.isLoading ? 'neutral' : permissions.isError ? 'danger' : paused ? 'danger' : baseline ? 'success' : 'neutral'
  const status = permissions.isLoading
    ? '读取中'
    : permissions.isError
      ? '读取失败'
      : paused
        ? '已暂停'
        : baseline
          ? '已启用'
          : '随会话生效'

  return (
    <Panel className="mb-4" data-test="group-default-read-scope">
      <PanelBody>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Typography.Text strong>组默认读取</Typography.Text>
              <StatusBadge tone={tone}>{status}</StatusBadge>
            </div>
            <Typography.Text type={permissions.isError ? 'danger' : 'secondary'}>
              {permissions.isError
                ? userFacingError(permissions.error)
                : paused
                  ? '本组会话已暂停读取组成员。'
                  : '本组会话默认可读组成员；额外读取在会话中追加。'}
            </Typography.Text>
          </div>
          {permissions.isError ? (
            <Button size="small" loading={permissions.isFetching} onClick={() => void permissions.refetch()}>
              重试
            </Button>
          ) : baseline && paused ? (
            <Popconfirm
              title="恢复组默认读取？"
              description="恢复后，本组会话重新可以读取组成员。"
              okText="恢复"
              cancelText="取消"
              onConfirm={() => restore.mutate(baseline.metadata.name)}
            >
              <Button size="small" loading={restore.isPending} data-test="restore-group-default">
                恢复读取
              </Button>
            </Popconfirm>
          ) : baseline ? (
            <Popconfirm
              title="暂停组默认读取？"
              description="暂停后，本组会话将不能再读取组成员，直到恢复。"
              okText="暂停"
              okButtonProps={{ danger: true }}
              cancelText="取消"
              onConfirm={() => pause.mutate(baseline.metadata.name)}
            >
              <Button size="small" danger loading={pause.isPending} data-test="pause-group-default">
                暂停读取
              </Button>
            </Popconfirm>
          ) : null}
        </div>
      </PanelBody>
    </Panel>
  )
}
