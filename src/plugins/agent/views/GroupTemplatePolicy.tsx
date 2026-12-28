import { useMessage } from '@/shell/i18n/messages'
import { AgentEnvApi } from '../../agentenv/domain/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Form, Modal, Tag, Typography, message } from 'antd'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentTemplatePolicy, ResourceGroup } from '@/types/agent'
import { cleanTemplatePolicy, templatePolicyProblem, type RequiredTemplatePolicy } from '@/domain/agent-template-policy'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'
import { GroupTagSelect } from './GroupTagSelect'

interface GroupTemplatePolicyForm {
  templatePolicy?: AgentTemplatePolicy
}

/**
 * The four template-name lists a resource group narrows its environments with.
 *
 * Names are typed as tags because template definitions belong to agentenv, not
 * to the group object: the console lets an operator name a template the
 * environment service will own, and agentenv checks the name when it creates
 * or changes an environment anchor.
 */
export function TemplatePolicyFields() {
  const msg = useMessage()

  const api = new AgentEnvApi('/api/v1/agentenv')
  const env = useQuery({ queryKey: ['group-templates', 'environments'], queryFn: () => api.listEnvTemplates(), retry: false })
  const middle = useQuery({ queryKey: ['group-templates', 'middleware'], queryFn: () => api.listMiddlewareTemplates(), retry: false })
  const value = Form.useWatch('templatePolicy') as AgentTemplatePolicy | undefined
  const clean = cleanTemplatePolicy(value)
  const envOptions = env.data?.items.map((v) => ({ label: v.name, value: v.name })) ?? []
  const middlewareOptions = middle.data?.items.map((v) => ({ label: v.name, value: v.name })) ?? []
  const unknown = [
    ...(env.data
      ? [...clean.allowedEnvironmentTemplates, ...clean.deniedEnvironmentTemplates].filter((n) => !envOptions.some((v) => v.value === n))
      : []),
    ...(middle.data
      ? [...clean.allowedMiddlewareTemplates, ...clean.deniedMiddlewareTemplates].filter(
          (n) => !middlewareOptions.some((v) => v.value === n),
        )
      : []),
  ]

  return (
    <div className="grid gap-x-4 md:grid-cols-2">
      {env.isError || middle.isError ? (
        <Alert
          className="col-span-full"
          type="warning"
          title={msg('部分模板目录无法读取，保留手动输入。请核对名称后保存。')}
          action={
            <Button
              onClick={() => {
                void env.refetch()
                void middle.refetch()
              }}
            >
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {unknown.length ? (
        <Alert
          className="col-span-full"
          type="warning"
          title={msg('当前可见目录未找到') + ' ' + unknown.join(msg('、')) + msg('。请检查是否已删除或拼写有误，保存不会自动移除。')}
        />
      ) : null}
      <Form.Item
        name={['templatePolicy', 'allowedEnvironmentTemplates']}
        label={msg('允许的环境模板')}
        extra={msg('留空表示不按环境模板名限制。')}
      >
        <GroupTagSelect
          placeholder={msg('输入模板名后回车，如 builtin-agent-runtime')}
          options={envOptions}
          data-test="template-policy-allowed-environment"
        />
      </Form.Item>
      <Form.Item
        name={['templatePolicy', 'deniedEnvironmentTemplates']}
        label={msg('禁止的环境模板')}
        extra={msg('禁止优先于允许；允许和禁止不能同时列出同一个模板。')}
      >
        <GroupTagSelect placeholder={msg('输入模板名后回车')} options={envOptions} data-test="template-policy-denied-environment" />
      </Form.Item>
      <Form.Item
        name={['templatePolicy', 'allowedMiddlewareTemplates']}
        label={msg('允许的中间件模板')}
        extra={msg('留空表示不按中间件模板名限制；导入的 Kit 也是中间件模板。')}
      >
        <GroupTagSelect
          placeholder={msg('输入模板名后回车，如 mysql')}
          options={middlewareOptions}
          data-test="template-policy-allowed-middleware"
        />
      </Form.Item>
      <Form.Item
        name={['templatePolicy', 'deniedMiddlewareTemplates']}
        label={msg('禁止的中间件模板')}
        extra={msg('禁止优先于允许；这里列出的模板不能绑定或动态挂载到组内环境。')}
      >
        <GroupTagSelect placeholder={msg('输入模板名后回车')} options={middlewareOptions} data-test="template-policy-denied-middleware" />
      </Form.Item>
    </div>
  )
}

function PolicyTags({ names, empty }: { names: string[]; empty: string }) {
  if (!names.length) {
    return (
      <Typography.Text type="secondary" className="text-xs">
        {empty}
      </Typography.Text>
    )
  }
  return (
    <span className="flex flex-wrap gap-1">
      {names.map((name) => (
        <Tag key={name} className="!mr-0">
          {name}
        </Tag>
      ))}
    </span>
  )
}

/**
 * A resource group's template policy: which environment templates its
 * environments may use and which middleware templates they may attach.
 */
export function GroupTemplatePolicy({ api, group, cluster }: { api: AgentApi; group: ResourceGroup; cluster: string }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<GroupTemplatePolicyForm>()
  const current = cleanTemplatePolicy(group.spec.templatePolicy)

  const save = useMutation({
    mutationFn: (policy: RequiredTemplatePolicy) => api.patchResourceGroup(namespace, name, { spec: { templatePolicy: policy } }, cluster),
    onSuccess: () => {
      void message.success(msg('模板策略已保存'))
      void queryClient.invalidateQueries({ queryKey: ['agent', 'group'] })
      void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
      void queryClient.invalidateQueries({ queryKey: ['agent', 'member-candidates'] })
      setOpen(false)
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const edit = () => {
    setError('')
    form.setFieldsValue({ templatePolicy: current })
    setOpen(true)
  }

  const submit = async () => {
    let values: GroupTemplatePolicyForm
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    const policy = cleanTemplatePolicy(values.templatePolicy)
    const problem = templatePolicyProblem(policy)
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    save.mutate(policy)
  }

  return (
    <>
      <Panel className="mb-4" data-test="group-template-policy">
        <PanelBody>
          <Section
            title={msg('模板策略')}
            description={msg(
              '限制本组可绑定的环境模板和可使用的中间件模板（含 Kit）；允许列表留空表示不限制，禁止优先。模板定义由智能体环境维护，这里只记录名称。',
            )}
            extra={
              <Button type="primary" size="small" icon={<Pencil size={13} />} onClick={edit} data-test="edit-group-template-policy">
                {msg('编辑模板策略')}
              </Button>
            }
          >
            <Descriptions
              bordered
              size="small"
              column={{ xs: 1, md: 2 }}
              items={[
                {
                  key: 'allowed-environment',
                  label: msg('允许的环境模板'),
                  children: <PolicyTags names={current.allowedEnvironmentTemplates} empty={msg('不限制（允许全部）')} />,
                },
                {
                  key: 'denied-environment',
                  label: msg('禁止的环境模板'),
                  children: <PolicyTags names={current.deniedEnvironmentTemplates} empty={msg('未禁止')} />,
                },
                {
                  key: 'allowed-middleware',
                  label: msg('允许的中间件模板'),
                  children: <PolicyTags names={current.allowedMiddlewareTemplates} empty={msg('不限制（允许全部）')} />,
                },
                {
                  key: 'denied-middleware',
                  label: msg('禁止的中间件模板'),
                  children: <PolicyTags names={current.deniedMiddlewareTemplates} empty={msg('未禁止')} />,
                },
              ]}
            />
          </Section>
        </PanelBody>
      </Panel>
      {open ? (
        <Modal
          open
          width={640}
          title={msg('编辑模板策略 · {{0}}', group.spec.displayName || name)}
          okText={msg('保存')}
          cancelText={msg('取消')}
          confirmLoading={save.isPending}
          onOk={() => void submit()}
          onCancel={() => setOpen(false)}
          data-test="edit-group-template-policy-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title={msg('模板策略未保存')} description={error} /> : null}
          <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
            {msg(
              '模板名为“智能体环境”中的环境模板名或中间件模板名（导入的 Kit 同样是中间件模板）。允许列表留空表示允许全部，禁止列表优先。',
            )}
          </Typography.Paragraph>
          <Form form={form} layout="vertical" initialValues={{ templatePolicy: current }}>
            <TemplatePolicyFields />
          </Form>
        </Modal>
      ) : null}
    </>
  )
}
