import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { sessionModificationApprovalIsEmpty } from '@/domain/agent-modification'
import {
  sessionPolicyContextOf,
  sessionPolicyDraftError,
  sessionPolicyDraftFrom,
  sessionPolicySpecFromDraft,
  type SessionModificationPolicyDraft,
} from '@/domain/agent-session-policy'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { SessionModificationPolicyFields } from './SessionModificationPolicyFields'

/**
 * The editor for the default-approval policy embedded on one AgentSession.
 *
 * The policy lives in `session.spec.modificationApproval` (there is no separate
 * policy object): saving replaces the whole embedded value through
 * `PUT /agentsessions/:namespace/:name/modification-approval`, and clearing
 * sends an empty spec. The session owner is the only caller. A matching request
 * skips owner consent and authority approval and executes once as the owner,
 * still bounded by live group membership, target UID and member RBAC; the
 * administrator guardrails keep priority. The backend resolves a new member
 * entry's UID and returns it, so existing UIDs are preserved here.
 */
export function SessionModificationPolicyDialog({
  api,
  group,
  cluster,
  session,
  onClose,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  session: AgentSession
  onClose: () => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const groupNamespace = group.metadata.namespace || session.metadata.namespace || ''
  const groupName = group.metadata.name
  const groupCluster = cluster || group.spec.cluster || ''
  const context = useMemo(() => {
    const base = sessionPolicyContextOf(session, groupCluster)
    return { ...base, namespace: base.namespace || groupNamespace }
  }, [session, groupCluster, groupNamespace])

  const existing = session.spec.modificationApproval
  const hasPolicy = !sessionModificationApprovalIsEmpty(existing)
  const baseDraft = useMemo(() => sessionPolicyDraftFrom(existing), [existing])
  const [editedDraft, setEditedDraft] = useState<SessionModificationPolicyDraft | null>(null)
  const [saveError, setSaveError] = useState('')
  const draft = editedDraft ?? baseDraft
  const updateDraft = (updater: (current: SessionModificationPolicyDraft) => SessionModificationPolicyDraft) => {
    setEditedDraft((current) => updater(current ?? baseDraft))
  }
  const draftError = sessionPolicyDraftError(draft)

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions'] })

  const save = useMutation({
    mutationFn: (spec: ReturnType<typeof sessionPolicySpecFromDraft>) =>
      api.updateSessionModificationApproval(context.namespace, context.name, spec, context.cluster),
    onSuccess: (_session, spec) => {
      invalidate()
      void message.success(
        sessionModificationApprovalIsEmpty(spec) ? msg('已清除会话审批策略，修改申请恢复人工审批流程') : msg('会话审批策略已更新'),
      )
      onClose()
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const clear = useMutation({
    mutationFn: () => api.updateSessionModificationApproval(context.namespace, context.name, {}, context.cluster),
    onSuccess: () => {
      invalidate()
      void message.success(msg('已清除会话审批策略，修改申请恢复人工审批流程'))
      onClose()
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const busy = save.isPending || clear.isPending
  const close = () => {
    if (busy) return
    onClose()
  }

  const submit = () => {
    if (busy) return
    if (draftError) {
      setSaveError(draftError)
      return
    }
    setSaveError('')
    const proposed = sessionPolicySpecFromDraft(draft)
    if (draft.members.length && JSON.stringify(draft.members) !== JSON.stringify(baseDraft.members)) {
      Modal.confirm({
        title: msg('确认自动执行的默认审批 ·') + ' ' + context.name,
        content: (
          <div>
            <p>
              {msg('以下成员及工具命中后可跳过人工确认。决策时限')} {draft.decisionTimeout || msg('按平台规则')}
              {msg('，管理员保护规则仍优先。')}
            </p>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify(proposed.defaultApprovedMembers, null, 2)}</pre>
          </div>
        ),
        okText: msg('确认默认审批'),
        okButtonProps: { danger: true },
        cancelText: msg('返回修改'),
        onOk: () => save.mutateAsync(proposed),
      })
    } else save.mutate(proposed)
  }

  return (
    <Modal
      open
      title={msg('会话审批策略 · {{0}}', session.metadata.name)}
      onCancel={close}
      closable={!busy}
      mask={{ closable: !busy }}
      keyboard={!busy}
      width={780}
      destroyOnHidden
      data-test="session-policy-dialog"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {hasPolicy ? (
              <Popconfirm
                title={msg('清除当前会话的审批策略？')}
                description={
                  <div>
                    {msg('清除后本会话的默认审批组员、允许工具与决策时限全部失效，修改申请恢复人工审批流程；管理员保护策略仍继续生效。')}
                    <div className="mt-1 break-all">
                      {msg('会话：')}
                      <Typography.Text code>{`${context.namespace}/${context.name}`}</Typography.Text>
                    </div>
                  </div>
                }
                okText={msg('确认清除')}
                cancelText={msg('取消')}
                onConfirm={() => clear.mutate()}
              >
                <Button
                  danger
                  icon={<Trash2 size={14} />}
                  loading={clear.isPending}
                  disabled={save.isPending}
                  data-test="clear-session-policy"
                >
                  {msg('清除策略')}
                </Button>
              </Popconfirm>
            ) : null}
          </div>
          <Space>
            <Button disabled={busy} onClick={close}>
              {msg('取消')}
            </Button>
            <Button
              type="primary"
              loading={save.isPending}
              disabled={Boolean(draftError) || clear.isPending}
              data-test="save-session-policy"
              onClick={submit}
            >
              {msg('保存策略')}
            </Button>
          </Space>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Alert
          type="info"
          showIcon
          icon={<ShieldCheck size={14} />}
          title={msg('审批策略随会话保存')}
          description={msg(
            '这里配置当前会话的默认审批策略，保存在该会话上。新建、克隆或重建会话时可继承已有会话的策略；命中默认审批的修改申请会跳过所有者同意与管理员审批，以会话所有者身份执行一次绑定写入，但仍校验组成员资格、目标 UID 与实时集群 RBAC；管理员保护策略中的立即拒绝、允许工具与更短期限始终优先。',
          )}
        />
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-weak">
          <span>
            {msg('会话')} <Typography.Text code>{session.metadata.name}</Typography.Text>
          </span>
          <span>
            {msg('· 所有者')} <Typography.Text code>{context.owner || '—'}</Typography.Text>
          </span>
          <span>
            {msg('· 范围')} <Typography.Text code>{context.namespace}</Typography.Text>
          </span>
          {hasPolicy ? (
            <Tag color={toneTagColor('info')} className="ml-1">
              {msg('已配置')}
            </Tag>
          ) : (
            <Tag className="ml-1">{msg('尚未配置')}</Tag>
          )}
        </div>
        <SessionModificationPolicyFields
          api={api}
          groupName={groupName}
          namespace={groupNamespace}
          cluster={groupCluster}
          draft={draft}
          onChange={updateDraft}
          disabled={busy}
          draftError={draftError}
        />
        {saveError ? (
          <Alert type="error" showIcon data-test="session-policy-save-error" title={msg('保存或清除未完成')} description={saveError} />
        ) : null}
        <div className="text-xs text-ink-weak">
          {msg('保存会整体替换当前会话上的策略：移除的默认审批组员、清空的允许工具或决策时限都不会保留；全部清空后保存等同于清除策略。')}
        </div>
      </div>
    </Modal>
  )
}
