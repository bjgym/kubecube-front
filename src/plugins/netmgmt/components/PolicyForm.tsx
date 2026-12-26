import { Button, Checkbox, Collapse, Input, Modal, Popconfirm, Space, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import { Field, FieldGrid, Panel, PanelBody, Section, KeyValueEditor } from '@/shell/components/primitives.tsx'
import { applyTemplate, policyTemplates, emptyRule, type PolicyDraft, type PolicyType, type RuleDraft } from '../domain/policy-form'
import { RuleEditor } from './RuleEditor'

export function PolicyForm({
  draft,
  mode,
  disabled,
  onChange,
}: {
  draft: PolicyDraft
  mode: 'create' | 'update' | 'delete'
  disabled?: boolean
  onChange: (draft: PolicyDraft) => void
}) {
  const update = (patch: Partial<PolicyDraft>) => onChange({ ...draft, ...patch })
  const updateRule = (direction: 'ingress' | 'egress', index: number, rule: RuleDraft) => {
    update({ [direction]: draft[direction].map((item, current) => (current === index ? rule : item)) })
  }
  const typeFor = (direction: 'ingress' | 'egress'): PolicyType => (direction === 'ingress' ? 'Ingress' : 'Egress')
  const addRule = (direction: 'ingress' | 'egress') => {
    const type = typeFor(direction)
    update({
      [direction]: [...draft[direction], emptyRule()],
      policyTypes: draft.policyTypes.includes(type) ? draft.policyTypes : [...draft.policyTypes, type],
    })
  }
  const changePolicyTypes = (next: PolicyType[]) => {
    const removed = draft.policyTypes.filter((type) => !next.includes(type))
    const cleared: Partial<Pick<PolicyDraft, 'ingress' | 'egress'>> = {}
    for (const type of removed) {
      const direction = type === 'Ingress' ? 'ingress' : 'egress'
      if (draft[direction].length > 0) cleared[direction] = []
    }
    if (Object.keys(cleared).length === 0) {
      update({ policyTypes: next })
      return
    }
    Modal.confirm({
      title: '关闭策略类型会移除对应规则',
      content: `已填写的${removed.map((type) => (type === 'Ingress' ? '入站' : '出站')).join('、')}规则将被移除。确定继续吗？`,
      okText: '移除规则',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => update({ policyTypes: next, ...cleared }),
    })
  }

  return (
    <div className="grid gap-5" data-testid="policy-form">
      <Section
        title="策略与作用对象"
        description="专业表单支持多条规则、网段和端口范围。需要表达式选择器时，请使用 JSON 模式。"
        className="grid gap-3"
      >
        <FieldGrid>
          <Field label="名称">
            {mode === 'create' ? (
              <Input
                aria-label="策略名称"
                value={draft.name}
                disabled={disabled}
                placeholder="策略名称"
                onChange={(event) => update({ name: event.target.value })}
              />
            ) : (
              <Input.TextArea aria-label="策略名称" value={draft.name} readOnly autoSize />
            )}
          </Field>
          <Field label="命名空间">
            <Input.TextArea aria-label="策略命名空间" value={draft.namespace} readOnly autoSize />
          </Field>
        </FieldGrid>
        <Collapse
          size="small"
          items={[
            {
              key: 'metadata',
              label: '标签与注解（可选）',
              children: (
                <>
                  <Field label="标签">
                    <KeyValueEditor
                      size="small"
                      entries={draft.labels}
                      disabled={disabled}
                      addLabel="添加标签"
                      onChange={(labels) => update({ labels })}
                    />
                  </Field>
                  <Field label="注解">
                    <KeyValueEditor
                      size="small"
                      entries={draft.annotations}
                      disabled={disabled}
                      addLabel="添加注解"
                      onChange={(annotations) => update({ annotations })}
                    />
                  </Field>
                </>
              ),
            },
          ]}
        />
        <Typography.Text strong>作用于哪些 Pod</Typography.Text>
        <Typography.Text type={draft.podSelector.length ? 'secondary' : 'warning'}>
          {draft.podSelector.length ? '仅选择同时符合以下标签的 Pod。' : '未设置标签，将选择 ' + draft.namespace + ' 内全部 Pod。'}
        </Typography.Text>
        <KeyValueEditor
          size="small"
          entries={draft.podSelector}
          disabled={disabled}
          keyPlaceholder="标签键"
          addLabel="添加选择器标签"
          onChange={(podSelector) => update({ podSelector })}
        />
      </Section>

      {mode === 'create' ? (
        <Section title="快速模板" description="套用模板仅替换方向与规则，保留名称、标签和作用对象。请按需调整。" className="grid gap-2">
          <Space wrap>
            {policyTemplates.map((template) => {
              const apply = () => onChange(applyTemplate(draft, template.key))
              const configured = draft.ingress.length > 0 || draft.egress.length > 0
              const button = (
                <Button size="small" disabled={disabled} onClick={configured ? undefined : apply}>
                  {template.label}
                </Button>
              )
              return configured ? (
                <Popconfirm
                  key={template.key}
                  title={`使用「${template.label}」替换已填规则？`}
                  okText="替换"
                  cancelText="取消"
                  onConfirm={apply}
                >
                  {button}
                </Popconfirm>
              ) : (
                <span key={template.key}>{button}</span>
              )
            })}
          </Space>
        </Section>
      ) : null}
      <Section
        title="隔离方向与允许规则"
        description="启用方向会隔离所选 Pod。各条规则和其他选中相同 Pod 的策略所允许的流量取并集。"
        className="grid gap-2"
      >
        <Checkbox.Group
          value={draft.policyTypes}
          disabled={disabled}
          options={[
            { label: '入站（Ingress）', value: 'Ingress' },
            { label: '出站（Egress）', value: 'Egress' },
          ]}
          onChange={(values) => changePolicyTypes(values as PolicyType[])}
        />
        {(['ingress', 'egress'] as const).map((direction) => {
          const enabled = draft.policyTypes.includes(typeFor(direction))
          if (!enabled && !draft[direction].length) return null
          return (
            <Section
              key={direction}
              title={direction === 'ingress' ? '允许哪些来源访问所选 Pod' : '允许所选 Pod 访问哪些目标'}
              extra={
                <Button
                  size="small"
                  icon={<Plus size={14} />}
                  disabled={disabled}
                  title={enabled ? undefined : `添加规则会自动勾选${direction === 'ingress' ? '入站' : '出站'}策略类型`}
                  onClick={() => addRule(direction)}
                >
                  添加{direction === 'ingress' ? '入站' : '出站'}规则
                </Button>
              }
              className="grid gap-3"
            >
              {!enabled ? (
                <Typography.Text type={draft[direction].length > 0 ? 'warning' : 'secondary'}>
                  {draft[direction].length > 0
                    ? `未勾选${direction === 'ingress' ? '入站（Ingress）' : '出站（Egress）'}策略类型，这些规则不会生效。`
                    : `未启用${direction === 'ingress' ? '入站（Ingress）' : '出站（Egress）'}策略类型。添加规则时会自动勾选。`}
                </Typography.Text>
              ) : draft[direction].length === 0 ? (
                <Typography.Text type="warning">
                  这条策略未放行任何{direction === 'ingress' ? '入站' : '出站'}连接。其他策略允许的连接仍可能通过。
                </Typography.Text>
              ) : null}
              {draft[direction].map((rule, index) => (
                <Panel key={`${direction}-${index}`}>
                  <PanelBody>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <Typography.Text strong>
                        {direction === 'ingress' ? '入站' : '出站'}规则 {index + 1}
                      </Typography.Text>
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<X size={14} />}
                        disabled={disabled}
                        onClick={() => update({ [direction]: draft[direction].filter((_item, current) => current !== index) })}
                      >
                        移除规则
                      </Button>
                    </div>
                    <RuleEditor
                      rule={rule}
                      direction={direction}
                      disabled={disabled}
                      onChange={(next) => updateRule(direction, index, next)}
                    />
                  </PanelBody>
                </Panel>
              ))}
            </Section>
          )
        })}
      </Section>
      {disabled || mode === 'delete' ? (
        <Space>
          <Typography.Text type="secondary">当前表单不可编辑。</Typography.Text>
        </Space>
      ) : null}
    </div>
  )
}
