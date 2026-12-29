import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Form, Input, Modal, Typography, message } from 'antd'
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { useAssistantSelection, useConsoleDraft, useOpenDraft } from '@/domain/console-draft'
import { isBaselinePermission } from '@/domain/agent-permission'
import type { AgentPermission, ResourceGroup } from '@/types/agent'
import type { AgentSessionUnified } from '@/types/agent-session-unified'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'

interface GroupManagementProps {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  restricted: boolean
  onDeleted: () => void
}

// The controller can adopt a baseline by group name, even after revocation.
// Only non-baseline grants have a final revocation. Expiry is recomputed from
// the grant's TTL, so an observed phase from a previous spec is insufficient.
function isRetiredGrant(permission: AgentPermission) {
  if (isBaselinePermission(permission) || !['Manual', 'Request'].includes(permission.spec.source)) return false
  const { status, metadata } = permission
  if (status?.phase === 'Revoked') return true
  if (status?.phase !== 'Expired') return false
  return typeof metadata.generation === 'number' && 'observedGeneration' in status && status.observedGeneration === metadata.generation
}

// The member list is scoped to the caller's visibility. Require an independent
// empty inventory from the controller as well, including its observed identity.
function sessionBelongsToGroup(session: AgentSessionUnified, group: { name: string; namespace: string; uid?: string; cluster: string }) {
  const scope = session.spec.scope
  if (scope && scope.kind && scope.kind !== 'ResourceGroup') return false
  const ref = scope?.kind === 'ResourceGroup' ? scope.ref : session.spec.groupRef
  if (!ref || ref.name !== group.name) return false
  if (group.uid && ref.uid && ref.uid !== group.uid) return false
  if (ref.namespace && ref.namespace !== group.namespace) return false
  if (ref.cluster && ref.cluster !== group.cluster) return false
  return true
}

async function inspectDeletion({ api, group, cluster, restricted }: GroupManagementProps) {
  const { name, namespace, uid } = group.metadata
  if (!namespace || !uid || !cluster) throw new Error(msg('资源组标识不完整，请刷新后重试。'))
  const [members, sessionList, permissions, network] = await Promise.all([
    api.listMembers(namespace, name, cluster),
    api.listAgentSessions({ scope: 'ResourceGroup', cluster, namespace }),
    restricted ? null : api.listAgentPermissions(namespace),
    restricted ? null : api.getSandboxNetworkPolicy(namespace, name, cluster),
  ])
  const sessions = sessionList.items.filter((session) => sessionBelongsToGroup(session, { name, namespace, uid, cluster }))
  // Read identity last. Listing members may involve a slow namespace scan.
  const current = await api.getResourceGroup(namespace, name, cluster)
  if (
    current.metadata.uid !== uid ||
    !current.metadata.resourceVersion ||
    current.metadata.name !== name ||
    current.metadata.namespace !== namespace ||
    current.spec.cluster !== cluster ||
    current.metadata.deletionTimestamp ||
    current.status?.groupUID !== uid ||
    members.groupUID !== uid ||
    members.group !== name ||
    members.namespace !== namespace
  ) {
    throw new Error(msg('资源组已变化或尚未完成同步，请刷新后重试。'))
  }
  if (
    members.counts.declared !== members.declared.length ||
    members.counts.derived !== members.derived.length ||
    sessionList.total !== sessionList.items.length ||
    (permissions && permissions.total !== permissions.items.length)
  ) {
    throw new Error(msg('关联清单不完整，无法确认删除影响。'))
  }
  const summary = current.status.members
  const count = Math.max(members.declared.length + members.derived.length, (summary?.declared ?? 0) + (summary?.derived ?? 0))
  const grants = (permissions?.items ?? []).filter((permission) => {
    const ref = permission.spec.groupRef
    return (ref?.uid ? ref.uid === uid : ref?.name === name) && !isRetiredGrant(permission)
  })
  // A terminal session still reserves its name. Rebuilding it and carrying
  // over its approval settings requires the original group's UID.
  const rebuildable = sessions.filter(({ status }) => status?.phase === 'Revoked' || status?.phase === 'Expired').length
  const releases = current.spec.helmBindings?.length
  const blockers = [
    count && msg('{{0}} 项组内资源', count),
    sessions.length &&
      msg('{{0}} 条会话记录{{1}}', sessions.length, rebuildable ? msg('（其中 {{0}} 条已结束，删除后无法按原名重建）', rebuildable) : ''),
    grants.length &&
      msg('{{0}} 条组授权{{1}}', grants.length, grants.some(isBaselinePermission) ? msg('（含可被同名组接管的默认授权）') : ''),
    releases && msg('{{0}} 个 Helm 关联', releases),
    network && msg('沙箱网络策略'),
  ].filter(Boolean)
  if (
    !count &&
    (members.conflicts?.length ||
      summary?.unlabelledWarnings ||
      current.status.phase !== 'Pending' ||
      !current.status.conditions?.some((item) => item.type === 'Ready' && item.status === 'False' && item.reason === 'NoMembers') ||
      (current.metadata.generation !== undefined && current.metadata.generation !== current.status.observedGeneration))
  ) {
    blockers.push(msg('组内资源状态尚未确认'))
  }
  return { blocked: blockers.join(msg('、')), version: current.metadata.resourceVersion }
}

export function GroupManagement(props: GroupManagementProps) {
  const msg = useMessage()

  const { api, group, cluster, onDeleted, restricted } = props
  const { name, namespace = '', uid } = group.metadata
  const client = useQueryClient()
  const target = { cluster, namespace, resource: 'resourcegroups' }
  const edit = useAgentAccess({ ...target, verb: 'patch' })
  const remove = useAgentAccess({ ...target, verb: 'delete' })
  const available = Boolean(uid && cluster && namespace && group.spec.cluster === cluster && !group.metadata.deletionTimestamp)
  const canEdit = available && edit.isSuccess && edit.data && !edit.isFetching
  const canDelete = available && remove.isSuccess && remove.data && !remove.isFetching
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'delete'; uid: string; version?: string; draftId?: string }>()
  const [displayName, setDisplayName] = useState('')
  const [description, setDescription] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const selection = useMemo(() => ({ group: name, groupUID: uid }), [name, uid])
  useAssistantSelection(selection)
  const updateDraft = useConsoleDraft('resource_group_update', {
    cluster,
    namespace,
    name,
    uid: uid || '',
  })
  const deleting = dialog?.kind === 'delete' && dialog.uid === uid
  const review = useQuery({
    queryKey: ['agent', 'delete-group', cluster, namespace, name, uid, restricted],
    queryFn: () => inspectDeletion(props),
    enabled: deleting && canDelete,
    retry: false,
    staleTime: 0,
  })
  const confirmed = canDelete && review.isSuccess && !review.isFetching && !review.data.blocked && confirmation === name
  useOpenDraft(edit.isFetching ? null : updateDraft, (draft) => {
    if (!uid || !canEdit || dialog) return
    setDisplayName(draft.fields.displayName ?? group.spec.displayName ?? '')
    setDescription(draft.fields.description ?? group.spec.description ?? '')
    setConfirmation('')
    setDialog({ kind: 'edit', draftId: draft.draftId, uid, version: group.metadata.resourceVersion })
  })
  const save = useMutation({
    mutationFn: async () => {
      if (!dialog || !uid || uid !== dialog.uid) throw new Error(msg('请重新选择资源组。'))
      if (deleting) {
        if (!confirmed) throw new Error(msg('请重新核对删除影响和资源组名称。'))
        // The API deletes by name. Recheck dependencies and identity as close
        // as possible to the write, including changes while the dialog was open.
        const latest = await inspectDeletion(props)
        if (latest.blocked || latest.version !== review.data.version) {
          throw new Error(msg('资源组或关联关系已变化，请重新检查后再删除。'))
        }
        await api.deleteResourceGroup(namespace, name, cluster)
        return 'delete'
      }
      if (!canEdit) throw new Error(msg('无法确认编辑权限，请稍后重试。'))
      const patch = {
        metadata: { uid, resourceVersion: dialog.version },
        spec: { displayName: displayName.trim() || null, description: description.trim() || null },
      }
      if (dialog.draftId) await api.patchResourceGroup(namespace, name, patch, cluster, dialog.draftId)
      else await api.patchResourceGroup(namespace, name, patch, cluster)
      return 'edit'
    },
    onSuccess: (action) => {
      setDialog(undefined)
      if (action === 'delete') {
        void message.success(msg('已提交删除资源组 {{0}} 的请求', name))
        onDeleted()
      } else {
        void message.success(msg('资源组信息已保存'))
        void client.invalidateQueries({ queryKey: ['agent', 'group', cluster, namespace, name] })
      }
      void client.invalidateQueries({ queryKey: ['agent', 'groups'] })
    },
  })

  return (
    <>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            {
              key: 'edit',
              label: msg('编辑信息'),
              icon: <Pencil size={14} />,
              disabled: !canEdit,
              title: !canEdit ? msg('需要资源组编辑权限') : undefined,
            },
            {
              key: 'delete',
              label: msg('删除资源组'),
              icon: <Trash2 size={14} />,
              danger: true,
              disabled: !canDelete,
              title: !canDelete ? msg('需要资源组删除权限') : undefined,
            },
          ],
          onClick: ({ key }) => {
            if (!uid || (key === 'delete' ? !canDelete : !canEdit)) return
            save.reset()
            setDisplayName(group.spec.displayName || '')
            setDescription(group.spec.description || '')
            setConfirmation('')
            setDialog({ kind: key === 'delete' ? 'delete' : 'edit', uid, version: group.metadata.resourceVersion })
          },
        }}
      >
        <Button type="text" size="small" icon={<Ellipsis size={17} />} aria-label={msg('更多资源组操作')} />
      </Dropdown>
      <Modal
        open={Boolean(dialog && dialog.uid === uid)}
        title={
          <span className="[overflow-wrap:anywhere]">
            {deleting ? msg('删除资源组') : msg('编辑资源组')} · {name}
          </span>
        }
        okText={deleting ? msg('确认删除') : msg('保存')}
        okButtonProps={{ danger: deleting, disabled: deleting ? !confirmed || save.isError : !canEdit }}
        confirmLoading={save.isPending}
        cancelText={msg('取消')}
        cancelButtonProps={{ disabled: save.isPending }}
        onCancel={() => {
          if (save.isPending) return
          setDialog(undefined)
        }}
        onOk={() => !save.isPending && save.mutate()}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary" className="[overflow-wrap:anywhere]">
          {cluster} / {namespace}
        </Typography.Paragraph>
        {deleting ? (
          <>
            {review.isFetching ? (
              <Typography.Text type="secondary">{msg('正在检查关联资源…')}</Typography.Text>
            ) : review.isError || review.data?.blocked ? (
              <Alert
                type="warning"
                showIcon
                title={review.isError ? msg('无法确认删除影响') : msg('仅可删除无关联的空组')}
                description={review.isError ? userFacingError(review.error) : review.data?.blocked}
                action={
                  <Button size="small" onClick={() => void review.refetch()}>
                    {msg('重新检查')}
                  </Button>
                }
              />
            ) : review.isSuccess ? (
              <>
                <Alert
                  className="mb-3"
                  type="warning"
                  showIcon
                  title={msg('删除后无法恢复本组及其配置')}
                  description={msg('未发现影响删除的关联。删除期间请勿新增关联，服务端不会锁定资源组。')}
                />
                <Form.Item label={msg('输入资源组名称以确认')} htmlFor="confirm-delete-group" layout="vertical">
                  <Input
                    id="confirm-delete-group"
                    autoComplete="off"
                    placeholder={name}
                    disabled={save.isPending}
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                  />
                </Form.Item>
              </>
            ) : null}
          </>
        ) : (
          <Form layout="vertical">
            <Form.Item label={msg('显示名')} htmlFor="group-display-name">
              <Input
                id="group-display-name"
                placeholder={name}
                maxLength={100}
                disabled={save.isPending}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </Form.Item>
            <Form.Item label={msg('描述')} htmlFor="group-description">
              <Input.TextArea
                id="group-description"
                maxLength={200}
                disabled={save.isPending}
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Form.Item>
          </Form>
        )}
        {save.isError ? (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            title={userFacingError(save.error)}
            action={
              deleting ? (
                <Button
                  size="small"
                  onClick={() => {
                    save.reset()
                    setConfirmation('')
                    void review.refetch()
                  }}
                >
                  {msg('重新检查')}
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </Modal>
    </>
  )
}
