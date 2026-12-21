import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Radio, Select, Spin, Tag, Typography, message } from 'antd'
import { Pencil, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import {
  getAgentEnvironmentAccess,
  saveAgentEnvironmentAccess,
  type AgentEnvironmentAccess,
  type AIEnvironmentGroup,
} from '@/api/agent-environment'
import {
  environmentAccessDraftFrom,
  environmentAccessDraftProblem,
  environmentAccessDraftToInput,
  environmentBindingSourceLabel,
  environmentOptionLabel,
  environmentRuntimeStatusLabel,
  environmentRuntimeStatusTone,
  environmentTemplateModeLabel,
  type EnvironmentAccessDraft,
} from '@/domain/agent-environment-access'
import { useFeatureState } from '@/shell/feature-service'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import type { ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'

const emptyDraft: EnvironmentAccessDraft = {
  templateMode: 'all',
  allowedTemplateIds: [],
  bindingMode: 'auto',
  bindingEnvironmentId: '',
}

/**
 * The neutral, editable view of the group's agent environment access.
 *
 * It is deliberately separate from the AI working-environment card: that card
 * is one operation scheme that provisions an environment, while this panel owns
 * what AI sessions may use and which environment is exposed. A person can see
 * and change the template policy or replace the binding without re-running the
 * scheme, and an explicit manual choice is never overwritten by it.
 */
export function GroupEnvironmentAccess({ group, cluster }: { group: ResourceGroup; cluster: string }) {
  const features = useFeatureState()
  const enabled = Boolean(features.features.agentenv) && import.meta.env.VITE_USE_MOCK !== 'true'
  const queryClient = useQueryClient()
  const groupUID = group.metadata.uid || group.status?.groupUID || ''
  const namespace = group.metadata.namespace || ''
  const groupName = group.metadata.name
  const groupCluster = group.spec.cluster || cluster
  const groupRef: AIEnvironmentGroup = { cluster: groupCluster, namespace, name: groupName, uid: groupUID }
  const queryKey = ['agent', 'environment-access', groupCluster, namespace, groupName, groupUID] as const
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<EnvironmentAccessDraft>(emptyDraft)
  const [saveError, setSaveError] = useState('')

  const access = useQuery({
    queryKey,
    queryFn: ({ signal }) => getAgentEnvironmentAccess(groupRef, signal),
    enabled: enabled && Boolean(groupUID && namespace && groupName && groupCluster),
    // The AI working environment is only one operation scheme; when it
    // provisions or replaces an environment, the neutral panel should show the
    // new binding without requiring the person to reload the page.
    refetchInterval: 10_000,
  })
  const current = access.data
  const problem = current ? environmentAccessDraftProblem(draft, current) : undefined
  const save = useMutation({
    mutationFn: () => saveAgentEnvironmentAccess(groupRef, environmentAccessDraftToInput(draft)),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next)
      setOpen(false)
      setSaveError('')
      void message.success('智能体环境接入已保存')
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })
  if (!enabled || !groupUID) return null

  const openEditor = () => {
    if (!current) return
    setDraft(environmentAccessDraftFrom(current))
    setSaveError('')
    setOpen(true)
  }
  const templateAllowed = (templateID: number) =>
    draft.templateMode === 'all' || (draft.templateMode === 'selected' && draft.allowedTemplateIds.includes(templateID))

  return (
    <Panel className="mb-4" data-test="group-environment-access">
      <PanelBody>
        <Section
          title="智能体环境接入"
          description="使用资源组 MCP 的 AI 通过这里接入本资源组的智能体环境。这里独立于上面的 AI 工作环境：AI 工作环境只是自动提供环境的一种方案，你可以在这里手动限制可用模板或改接另一个环境。"
          extra={
            !access.isError ? (
              <div className="flex flex-wrap gap-2">
                <Button icon={<RefreshCw size={14} />} loading={access.isFetching} onClick={() => void access.refetch()}>
                  刷新
                </Button>
                <Button type="primary" icon={<Pencil size={14} />} disabled={!current} onClick={openEditor}>
                  编辑接入
                </Button>
              </div>
            ) : null
          }
        >
          {access.isLoading ? (
            <div className="flex items-center gap-2 py-2 text-ink-weak">
              <Spin size="small" /> 正在读取智能体环境接入…
            </div>
          ) : null}
          {access.isError ? (
            <Alert
              type="warning"
              showIcon
              title="暂时无法读取智能体环境接入"
              description={userFacingError(access.error)}
              action={
                <Button size="small" onClick={() => void access.refetch()}>
                  重试
                </Button>
              }
            />
          ) : null}
          {current ? <EnvironmentAccessSummary access={current} /> : null}
        </Section>
      </PanelBody>

      <Modal
        open={open}
        title="编辑智能体环境接入"
        onCancel={() => setOpen(false)}
        onOk={() => {
          if (problem) return
          save.mutate()
        }}
        okText="保存"
        cancelText="取消"
        confirmLoading={save.isPending}
        okButtonProps={{ disabled: Boolean(problem) }}
        width={640}
      >
        <div className="flex flex-col gap-5">
          {saveError ? <Alert type="error" showIcon title="保存失败" description={saveError} /> : null}
          <div>
            <Typography.Text strong>AI 可以使用哪些环境模板</Typography.Text>
            <Typography.Paragraph type="secondary" className="mt-1">
              这是模板白名单：即使某个方案创建了其他模板的环境，使用资源组 MCP 的 AI 也不会接入它。
            </Typography.Paragraph>
            <Radio.Group
              value={draft.templateMode}
              onChange={(event) => {
                const templateMode = event.target.value as EnvironmentAccessDraft['templateMode']
                setDraft((previous) => ({
                  ...previous,
                  templateMode,
                  allowedTemplateIds: templateMode === 'selected' ? previous.allowedTemplateIds : [],
                }))
              }}
            >
              <div className="flex flex-col gap-1">
                <Radio value="all">全部模板</Radio>
                <Radio value="selected">仅允许指定模板</Radio>
                <Radio value="none">不允许使用任何环境</Radio>
              </div>
            </Radio.Group>
            {draft.templateMode === 'selected' ? (
              <Select
                className="mt-3 w-full"
                mode="multiple"
                allowClear
                placeholder="选择一个或多个环境模板"
                value={draft.allowedTemplateIds}
                options={(current?.templates ?? []).map((template) => ({ value: template.id, label: template.name }))}
                onChange={(values: number[]) => setDraft((previous) => ({ ...previous, allowedTemplateIds: values }))}
              />
            ) : null}
          </div>

          <div>
            <Typography.Text strong>接入哪个环境</Typography.Text>
            <Typography.Paragraph type="secondary" className="mt-1">
              自动方案目前会读取“AI 工作环境”准备的环境；手动指定会覆盖这个来源，直到你改回自动。
            </Typography.Paragraph>
            <Radio.Group
              value={draft.bindingMode}
              onChange={(event) =>
                setDraft((previous) => ({
                  ...previous,
                  bindingMode: event.target.value as EnvironmentAccessDraft['bindingMode'],
                  bindingEnvironmentId: event.target.value === 'environment' ? previous.bindingEnvironmentId : '',
                }))
              }
            >
              <div className="flex flex-col gap-1">
                <Radio value="auto">由方案自动提供</Radio>
                <Radio value="environment">手动指定环境</Radio>
                <Radio value="none">不接入环境</Radio>
              </div>
            </Radio.Group>
            {draft.bindingMode === 'environment' ? (
              (current?.environments ?? []).length ? (
                <Select
                  className="mt-3 w-full"
                  placeholder="选择本资源组命名空间下的环境"
                  value={draft.bindingEnvironmentId || undefined}
                  options={(current?.environments ?? []).map((environment) => ({
                    value: environment.id,
                    label: environmentOptionLabel(environment),
                    disabled: !templateAllowed(environment.template_id),
                  }))}
                  onChange={(value: string) => setDraft((previous) => ({ ...previous, bindingEnvironmentId: value }))}
                />
              ) : (
                <Alert
                  className="mt-3"
                  type="info"
                  showIcon
                  title="这个资源组命名空间下还没有环境"
                  description="你可以在智能体环境控制台创建运行时实例后，再回来手动接入。"
                />
              )
            ) : null}
          </div>

          {problem ? <Alert type="warning" showIcon title={problem} /> : null}
        </div>
      </Modal>
    </Panel>
  )
}

function EnvironmentAccessSummary({ access }: { access: AgentEnvironmentAccess }) {
  const binding = access.binding
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={access.accessible ? 'success' : 'warning'}>{access.accessible ? 'AI 会话可用' : 'AI 会话不可用'}</StatusBadge>
        {!access.accessible && access.blocked_reason ? <Typography.Text type="secondary">{access.blocked_reason}</Typography.Text> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text strong>可用模板：</Typography.Text>
        <Typography.Text>{environmentTemplateModeLabel(access)}</Typography.Text>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text strong>当前环境：</Typography.Text>
        {binding ? (
          <>
            <Typography.Text>{binding.name || binding.environment_id}</Typography.Text>
            <Typography.Text type="secondary">{binding.template_name || `模板 #${binding.template_id}`}</Typography.Text>
            {binding.status ? (
              <Tag color={toneTagColor(environmentRuntimeStatusTone(binding.status))}>{environmentRuntimeStatusLabel(binding.status)}</Tag>
            ) : null}
            <Tag color={toneTagColor(binding.source === 'manual' ? 'info' : 'neutral')}>
              {environmentBindingSourceLabel(binding.source)}
            </Tag>
          </>
        ) : (
          <Typography.Text type="secondary">未接入环境</Typography.Text>
        )}
      </div>
      <Typography.Text type="secondary">
        会话还需要具备 <Typography.Text code>agent_environment</Typography.Text>{' '}
        工具；本页只决定资源组这一侧允许使用哪些模板、接入哪个环境。修改后，下一次组 MCP 调用立即生效。
      </Typography.Text>
    </div>
  )
}
