import { useMessage } from '@/shell/i18n/messages'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, Modal, Select, message } from 'antd'
import type { AgentApi } from '@/api/agent'
import { namespaceApi } from '@/api/cluster'
import { groupCreateDenied } from '@/domain/agent-access'
import { sessionModeLabel } from '@/domain/agent-session'
import { cleanTemplatePolicy, templatePolicyIsEmpty, templatePolicyProblem } from '@/domain/agent-template-policy'
import { useState } from 'react'
import type { ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import type { AgentScope } from '../scope'
import { useAgentAccess } from '../use-access'
import { TemplatePolicyFields } from './GroupTemplatePolicy'

interface GroupForm {
  name: string
  displayName?: string
  description?: string
  cluster: string
  defaultMode?: 'readonly' | 'sandbox'
  templatePolicy?: {
    allowedEnvironmentTemplates?: string[]
    deniedEnvironmentTemplates?: string[]
    allowedMiddlewareTemplates?: string[]
    deniedMiddlewareTemplates?: string[]
  }
}

export function GroupCreateDialog({
  api,
  scope,
  restricted,
  initialValues,
  onClose,
  onCreated,
}: {
  api: AgentApi
  scope: AgentScope
  restricted: boolean
  initialValues: Partial<GroupForm>
  onClose: () => void
  onCreated: (group: ResourceGroup) => void
}) {
  const msg = useMessage()

  const [saving, setSaving] = useState(false)
  const queryClient = useQueryClient()
  const [form] = Form.useForm<GroupForm>()
  const selectedCluster = Form.useWatch('cluster', form) || scope.cluster
  const createPermission = useAgentAccess({
    cluster: restricted ? scope.cluster : selectedCluster,
    namespace: scope.namespace,
    verb: 'create',
    resource: 'resourcegroups',
  })
  const createDenied = createPermission.data === false
  const crossCluster = !restricted && selectedCluster !== scope.cluster
  const lookup = useQuery({
    queryKey: ['agent', 'namespace-check', selectedCluster, scope.namespace],
    enabled: crossCluster,
    queryFn: async () => {
      const result = await namespaceApi.list(selectedCluster, { fieldSelector: 'metadata.name=' + scope.namespace })
      return result.items.some((item) => item.metadata.name === scope.namespace)
    },
  })
  const blocked =
    createDenied ||
    createPermission.isFetching ||
    createPermission.isError ||
    (crossCluster && (lookup.data !== true || lookup.isFetching || lookup.isError || createPermission.data !== true))
  const submit = async () => {
    if (!scope.namespace) {
      void message.error(msg('请先选择一个空间，资源组创建在空间内'))
      return
    }
    if (saving) return
    if (blocked) {
      void message.error(groupCreateDenied(scope.namespace))
      return
    }
    try {
      const values = await form.validateFields()
      const policy = cleanTemplatePolicy(values.templatePolicy)
      const policyProblem = templatePolicyProblem(policy)
      if (policyProblem) {
        void message.error(policyProblem)
        return
      }
      setSaving(true)
      const created = await api.createResourceGroup({
        namespace: scope.namespace,
        name: values.name,
        displayName: values.displayName,
        description: values.description,
        cluster: restricted ? scope.cluster : values.cluster || scope.cluster,
        defaultMode: restricted ? 'readonly' : values.defaultMode || 'readonly',
        templatePolicy: templatePolicyIsEmpty(policy) ? undefined : policy,
      })
      void message.success(msg('资源组 {{0}} 已创建', values.name))
      onCreated(created)
      void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return
      void message.error(userFacingError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={msg('新建资源组')}
      open
      onOk={submit}
      onCancel={onClose}
      okText={msg('创建并选择资源')}
      cancelText={msg('取消')}
      confirmLoading={saving}
      closable={!saving}
      mask={{ closable: !saving }}
      keyboard={!saving}
      cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ disabled: blocked }}
      data-test="create-resource-group-modal"
    >
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-ink-weak">
        <span data-test={restricted ? 'group-cluster-fixed' : undefined}>{selectedCluster}</span> / {scope.namespace}
        {restricted ? <span data-test="group-default-mode-fixed">{msg('只读（readonly）')}</span> : null}
      </div>
      {createPermission.isError || (crossCluster && blocked) ? (
        <Alert
          type="warning"
          title={msg('尚未确认目标空间或创建权限 ·') + ' ' + selectedCluster + ' / ' + scope.namespace}
          action={
            <Button
              onClick={() => {
                void createPermission.refetch()
                if (crossCluster) void lookup.refetch()
              }}
            >
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('没有创建资源组的权限')}
          description={groupCreateDenied(scope.namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}

      <Form
        form={form}
        layout="vertical"
        initialValues={{ ...initialValues, cluster: scope.cluster, defaultMode: 'readonly' }}
        disabled={saving}
      >
        <Form.Item name="name" label={msg('资源组名称')} rules={[{ required: true, whitespace: true, message: msg('资源组名称不能为空') }]}>
          <Input placeholder={msg('如 shop-web')} />
        </Form.Item>
        <Form.Item name="displayName" label={msg('显示名（可选）')}>
          <Input placeholder={msg('如 在线商城')} maxLength={100} />
        </Form.Item>
        <Collapse
          size="small"
          ghost
          defaultActiveKey={initialValues.description ? ['options'] : []}
          items={[
            {
              key: 'options',
              label: msg('更多选项'),
              children: (
                <>
                  <Form.Item name="description" label={msg('描述')}>
                    <Input.TextArea rows={2} maxLength={200} placeholder={msg('说明资源组的用途')} />
                  </Form.Item>
                  {!restricted ? (
                    <>
                      <Form.Item name="cluster" label={msg('集群')} rules={[{ required: true }]}>
                        <Select options={scope.clusters} placeholder={msg('选择集群')} popupMatchSelectWidth={false} />
                      </Form.Item>
                      <Form.Item name="defaultMode" label={msg('默认会话模式')}>
                        <Select
                          options={[
                            { value: 'readonly', label: `${sessionModeLabel('readonly')}（readonly）` },
                            { value: 'sandbox', label: msg('沙箱（sandbox）') },
                          ]}
                        />
                      </Form.Item>
                      <Collapse
                        size="small"
                        items={[
                          {
                            key: 'templates',
                            label: msg('模板策略（可选）'),
                            children: (
                              <div data-test="group-template-policy-fields">
                                <div className="mb-2 text-xs text-ink-weak">
                                  {msg('模板定义在“智能体环境”中维护。允许列表留空表示不限制，禁止优先。')}
                                </div>
                                <TemplatePolicyFields />
                              </div>
                            ),
                          },
                        ]}
                      />
                    </>
                  ) : null}
                </>
              ),
            },
          ]}
        />
      </Form>
    </Modal>
  )
}
