import { useMessage } from '@/shell/i18n/messages'
import { useMutation } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Typography } from 'antd'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi, SessionInput } from '@/api/agent'
import {
  PERMANENT_SESSION_TTL,
  SESSION_TTL_OPTIONS,
  sessionInput,
  sessionModesFor,
  sessionPhaseLabel,
  sessionProblem,
  sessionTtlOptions,
  sessionTtlProblem,
  suggestCloneSessionName,
  validTtl,
} from '@/domain/agent-session'
import {
  ownedSessionPolicySources,
  sessionHasModificationApproval,
  sessionPolicyDraftError,
  sessionPolicyDraftFrom,
  sessionPolicySpecFromDraft,
  type SessionModificationPolicyDraft,
} from '@/domain/agent-session-policy'
import type { AgentSession, AgentSessionMode, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { SessionModificationPolicyFields } from './SessionModificationPolicyFields'

export type SessionCreateMode = 'create' | 'clone' | 'rebuild'
/** Select sentinel for "do not inherit"; a DNS session name cannot collide with it. */
const NO_INHERIT = '__none__'

interface SessionForm {
  name: string
  mode: AgentSessionMode
  /** The client the session is issued to; empty means the controller's default. */
  client?: string
  sessionTtl?: string
  /** The sandbox lifetime is independent of the session. */
  ttl?: string
}

/**
 * The create-session dialog for a normal create, a clone and a rebuild.
 *
 * All three create a new session record, so one dialog carries the session
 * form and the embedded default-approval policy. Clone and rebuild preselect
 * the source session as the inheritance source and copy its policy into an
 * editable draft; rebuild additionally locks the name and sends `recreate:
 * true`, which replaces the terminal same-name record with a new UID. The
 * dialog always sends an explicit `spec.modificationApproval` in non-grain
 * workspaces (copied policy or `{}` after clearing), so a retry never falls
 * back to an unintended inherited policy.
 */
export function SessionCreateDialog({
  api,
  group,
  cluster,
  restricted = false,
  mode = 'create',
  prepared,
  sourceSession,
  sessions,
  currentUser,
  onClose,
  onCreated,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  restricted?: boolean
  mode?: SessionCreateMode
  prepared?: Record<string, string>
  sourceSession?: AgentSession
  sessions: readonly AgentSession[]
  currentUser: string
  onClose: () => void
  onCreated: (session: AgentSession, mode: SessionCreateMode) => void
}) {
  const msg = useMessage()

  const groupNamespace = group.metadata.namespace || ''
  const groupName = group.metadata.name
  const groupCluster = cluster || group.spec.cluster || ''
  const [form] = Form.useForm<SessionForm>()
  const [submitError, setSubmitError] = useState('')

  const modes = sessionModesFor(restricted)
  // Clone and rebuild start from the source session's own mode/client/sandbox
  // TTL (still editable) so rebuilding a sandbox session in a readonly-default
  // group does not silently turn it into a readonly one.
  const sourceMode =
    mode !== 'create' && (sourceSession?.spec.mode === 'readonly' || sourceSession?.spec.mode === 'sandbox')
      ? sourceSession.spec.mode
      : undefined
  const defaultMode: AgentSessionMode = restricted ? 'readonly' : sourceMode || group.spec.agent?.defaultMode || 'readonly'
  const initialClient = mode !== 'create' ? sourceSession?.spec.owner?.client?.trim() || '' : ''
  const sourceTtlCandidate =
    mode === 'create' && !restricted && prepared?.mode === 'sandbox' && prepared.ttl
      ? prepared.ttl
      : mode !== 'create' && !restricted && sourceMode === 'sandbox'
        ? sourceSession?.spec.sandbox?.ttl?.trim() || ''
        : ''
  const groupLimit = group.spec.agent?.maxSessionTTL
  const sessionOptions = sessionTtlOptions(groupLimit)
  const sourceLifetime = mode === 'create' ? '' : sourceSession?.spec.ttl || ''
  const sessionLifetime = sessionTtlProblem(sourceLifetime, groupLimit) ? '' : sourceLifetime
  if (sessionLifetime && !sessionOptions.some((option) => option.value === sessionLifetime)) {
    sessionOptions.push({ value: sessionLifetime, label: sessionLifetime })
  }
  const sourceTtl = sourceTtlCandidate !== PERMANENT_SESSION_TTL && validTtl(sourceTtlCandidate) ? sourceTtlCandidate : ''
  const ttlOptions: Array<{ value: string; label: string }> = SESSION_TTL_OPTIONS.map((option) => ({
    value: option.value,
    label: option.value ? option.label : msg('采用默认值'),
  }))
  if (sourceTtl && !ttlOptions.some((option) => option.value === sourceTtl)) {
    ttlOptions.push({ value: sourceTtl, label: sourceTtl })
  }
  const watchedMode = Form.useWatch('mode', form)
  const selectedMode: AgentSessionMode = restricted ? 'readonly' : watchedMode || defaultMode

  const initialName = useMemo(() => {
    if (mode === 'rebuild' && sourceSession) return sourceSession.metadata.name
    if (mode === 'clone' && sourceSession) {
      return suggestCloneSessionName(
        sourceSession.metadata.name,
        sessions.map((session) => session.metadata.name),
      )
    }
    return ''
  }, [mode, sourceSession, sessions])

  const initialSource = mode !== 'create' && sourceSession && sourceSession.spec.owner?.user === currentUser ? sourceSession : undefined
  const [inheritFrom, setInheritFrom] = useState(initialSource?.metadata.name || NO_INHERIT)
  const [draft, setDraft] = useState<SessionModificationPolicyDraft>(() => sessionPolicyDraftFrom(initialSource?.spec.modificationApproval))

  const inheritanceSources = useMemo(() => {
    const base = [...sessions]
    if (sourceSession && !base.some((session) => session.metadata.name === sourceSession.metadata.name)) {
      base.unshift(sourceSession)
    }
    return ownedSessionPolicySources(base, currentUser)
  }, [sessions, sourceSession, currentUser])

  const inheritOptions = useMemo(
    () => [
      { value: NO_INHERIT, label: msg('不继承（不使用默认审批策略）') },
      ...inheritanceSources.map((session) => ({
        value: session.metadata.name,
        label: `${session.metadata.name} · ${sessionPhaseLabel(session.status?.phase)}${
          sessionHasModificationApproval(session) ? ' ' + msg('· 已配置策略') : ' ' + msg('· 未配置策略')
        }`,
      })),
    ],
    [inheritanceSources, msg],
  )

  const nameLocked = mode === 'rebuild'
  const draftError = restricted ? '' : sessionPolicyDraftError(draft)
  const policyBlank =
    draft.defaultAction === 'Manual' && !draft.decisionTimeout.trim() && draft.allowedTools.length === 0 && draft.members.length === 0
  const title =
    mode === 'rebuild'
      ? msg('重建会话 · {{0}}', sourceSession?.metadata.name || groupName)
      : mode === 'clone'
        ? msg('克隆会话 · {{0}}', sourceSession?.metadata.name || groupName)
        : msg('新建会话 · {{0}}', groupName)
  const okText = mode === 'rebuild' ? msg('重建') : mode === 'clone' ? msg('克隆') : msg('创建')

  const create = useMutation({
    mutationFn: (input: SessionInput) => api.createSession(groupNamespace, groupName, input, groupCluster),
    onSuccess: (session) => onCreated(session, mode),
    onError: (error) => setSubmitError(userFacingError(error)),
  })

  const close = () => {
    if (create.isPending) return
    onClose()
  }

  const selectInheritance = (value: string) => {
    setInheritFrom(value)
    const source = value === NO_INHERIT ? undefined : inheritanceSources.find((session) => session.metadata.name === value)
    setDraft(sessionPolicyDraftFrom(source?.spec.modificationApproval))
    setSubmitError('')
  }

  const clearPolicy = () => {
    setInheritFrom(NO_INHERIT)
    setDraft(sessionPolicyDraftFrom())
    setSubmitError('')
  }

  const updateDraft = (updater: (current: SessionModificationPolicyDraft) => SessionModificationPolicyDraft) => {
    setDraft((current) => updater(current))
  }

  const submit = async () => {
    if (create.isPending) return
    if (!restricted && draftError) {
      setSubmitError(draftError)
      return
    }
    let values: SessionForm
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    const normalized = {
      ...values,
      name: values.name.trim(),
      mode: restricted ? ('readonly' as const) : values.mode || ('readonly' as const),
      ttl: restricted ? '' : values.ttl,
    }
    const base = sessionInput(normalized)
    if (!base) {
      setSubmitError(sessionProblem(normalized) || msg('会话参数不完整'))
      return
    }
    const approval = sessionPolicySpecFromDraft(draft)
    const input: SessionInput = {
      ...base,
      ...(values.sessionTtl ? { sessionTtl: values.sessionTtl } : mode === 'rebuild' && sourceLifetime ? { sessionTtl: null } : {}),
      // Non-grain creates always send the policy explicitly: the chosen copy or
      // `{}` after clearing, so a retry of a rebuild cannot inherit by accident.
      ...(restricted ? {} : { modificationApproval: approval }),
      ...(mode === 'rebuild' ? { recreate: true } : {}),
    }
    setSubmitError('')
    create.mutate(input)
  }

  return (
    <Modal
      open
      title={title}
      onOk={() => void submit()}
      onCancel={close}
      okText={okText}
      cancelText={msg('取消')}
      confirmLoading={create.isPending}
      okButtonProps={{ disabled: !restricted && Boolean(draftError) }}
      closable={!create.isPending}
      mask={{ closable: !create.isPending }}
      keyboard={!create.isPending}
      width={860}
      destroyOnHidden
      data-test="create-session-modal"
    >
      {restricted ? (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title={msg('受限工作空间仅支持只读会话')}
          description={msg(
            '受限工作空间不提供沙箱会话、写工具与默认审批策略；只读会话的读取范围由资源组与组默认授权决定。创建回答 202，就绪后会自动打开接入向导。',
          )}
        />
      ) : mode === 'rebuild' ? (
        <Alert
          type="warning"
          showIcon
          className="mb-3"
          data-test="session-recreate-warning"
          title={msg('重建会替换同名旧会话记录')}
          description={msg(
            '提交后将先删除旧会话 {{0}}/{{1}}（{{2}}），再以相同名称创建新会话：新会话使用新 UID，旧令牌立即失效；旧会话的修改申请、授权与审计记录保留。',
            groupNamespace,
            sourceSession?.metadata.name || '',
            sourceSession?.status?.phase ? sessionPhaseLabel(sourceSession.status.phase) : msg('终态'),
          )}
        />
      ) : mode === 'clone' ? (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          data-test="session-clone-notice"
          title={msg('克隆会保留源会话')}
          description={msg(
            '将创建一个新会话，源会话 {{0}} 及其记录保持不变；默认继承源会话的审批策略，可在下方修改或清除。克隆创建后不会自动打开接入向导，就绪后可点击「接入 AI」。',
            sourceSession?.metadata.name || '',
          )}
        />
      ) : (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title={msg('创建后由控制器准备会话')}
          description={msg(
            '创建回答 202，此时还没有令牌。会话就绪后会自动打开接入向导；也可以在会话行点击「接入 AI」。会话到期或撤销后不能再接入，只能新建会话。',
          )}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          name: prepared?.session || initialName,
          mode: restricted ? 'readonly' : prepared?.mode === 'sandbox' || prepared?.mode === 'readonly' ? prepared.mode : defaultMode,
          client: initialClient,
          sessionTtl: sessionLifetime,
          ttl: sourceTtl,
        }}
      >
        <Form.Item
          name="name"
          label={nameLocked ? msg('会话名称（重建锁定）') : msg('会话名称')}
          extra={mode === 'clone' ? msg('已按源会话名称建议；可修改，不能与现有会话重名。') : undefined}
          rules={[
            { required: true, message: msg('会话名称不能为空') },
            {
              pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/,
              message: msg('会话名称请使用小写字母、数字或中划线'),
            },
          ]}
        >
          <Input placeholder={msg('如 sess-readonly-1')} disabled={nameLocked} data-test="session-name" />
        </Form.Item>
        {restricted ? (
          <Form.Item label={msg('模式')} extra={msg('受限工作空间只支持只读会话，不提供沙箱模式。')}>
            <Typography.Text data-test="session-mode-fixed">{`${modes[0]?.label || msg('只读')}（readonly）`}</Typography.Text>
          </Form.Item>
        ) : (
          <Form.Item name="mode" label={msg('模式')}>
            <Select
              aria-label={msg('会话模式')}
              data-test="session-mode"
              options={modes.map((entry) => ({ value: entry.value, label: `${entry.label}${msg('：')}${entry.hint}` }))}
            />
          </Form.Item>
        )}
        <Form.Item name="sessionTtl" label={msg('会话有效期')}>
          <Select aria-label={msg('会话有效期')} data-test="session-lifetime" options={sessionOptions} />
        </Form.Item>
        <Form.Item name="client" label={msg('AI 客户端（可选）')}>
          <Input placeholder={msg('例如 claude-code；留空使用默认客户端')} data-test="session-client" />
        </Form.Item>
        {!restricted && selectedMode === 'sandbox' ? (
          <Form.Item
            name="ttl"
            preserve={false}
            label={msg('沙箱有效期（可选）')}
            extra={msg('沙箱最长保留 24 小时。永久会话的沙箱仍会到期。')}
            rules={[
              {
                validator: async (_rule, value) => {
                  if (!validTtl(String(value || ''))) throw new Error(msg('请选择或填写 30m、8h 这样的时长'))
                },
              },
            ]}
          >
            <Select
              allowClear
              placeholder={msg('采用默认值')}
              aria-label={msg('沙箱有效期')}
              data-test="session-ttl"
              options={ttlOptions}
            />
          </Form.Item>
        ) : null}
        {!restricted ? (
          <div className="rounded-md border border-line-soft p-3" data-test="create-session-policy">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Typography.Text strong>{msg('默认审批策略')}</Typography.Text>
                <div className="mt-1 text-xs text-ink-weak">
                  {msg(
                    '策略保存在新会话上；命中默认审批的修改申请跳过所有者同意与管理员审批，以会话所有者身份执行一次绑定写入。管理员保护策略仍会收紧或拒绝。',
                  )}
                </div>
              </div>
              <Button
                size="small"
                icon={<Trash2 size={13} />}
                data-test="clear-create-session-policy"
                disabled={create.isPending || (policyBlank && inheritFrom === NO_INHERIT)}
                onClick={clearPolicy}
              >
                {msg('清除策略')}
              </Button>
            </div>
            <div className="mt-3">
              <label htmlFor="session-policy-inherit">
                <Typography.Text strong>{msg('继承策略自')}</Typography.Text>
              </label>
              <Select
                id="session-policy-inherit"
                className="mt-2 w-full"
                aria-label={msg('继承策略自')}
                data-test="session-policy-inherit"
                showSearch
                optionFilterProp="label"
                disabled={create.isPending}
                value={inheritFrom}
                options={inheritOptions}
                onChange={(value) => selectInheritance(value)}
              />
              <div className="mt-1 text-xs text-ink-weak">
                {msg(
                  '仅列出你本人在该资源组中的会话（含回收站）；选择后会把该会话的审批策略复制一份，仍可继续修改或清除。清除后提交会显式发送空策略',
                )}
                {'{}'}
                {msg('，不会沿用源会话的策略。')}
              </div>
              {initialSource ? (
                <div className="mt-1 text-xs text-ink-weak">
                  {mode === 'rebuild'
                    ? msg('已预选旧会话 {{0}} 的策略；清除后重建的新会话将不带默认审批策略。', initialSource.metadata.name)
                    : msg('已复制源会话 {{0}} 的策略；源会话保持不变。', initialSource.metadata.name)}
                </div>
              ) : null}
            </div>
            <div className="mt-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <ShieldCheck size={14} />
                <Typography.Text strong>{msg('策略内容')}</Typography.Text>
                {inheritFrom !== NO_INHERIT ? (
                  <Typography.Text type="secondary" className="text-xs">
                    {msg('当前基于')} {inheritFrom} {msg('的策略副本')}
                  </Typography.Text>
                ) : null}
              </div>
              <SessionModificationPolicyFields
                key={inheritFrom === NO_INHERIT ? 'manual' : inheritFrom}
                api={api}
                groupName={groupName}
                namespace={groupNamespace}
                cluster={groupCluster}
                draft={draft}
                onChange={updateDraft}
                disabled={create.isPending}
                draftError={restricted ? '' : draftError}
              />
            </div>
          </div>
        ) : null}
        {submitError ? (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            data-test="create-session-error"
            title={msg('创建会话未完成')}
            description={submitError}
          />
        ) : null}
      </Form>
    </Modal>
  )
}
