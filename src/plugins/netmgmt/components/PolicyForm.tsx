import { Button, Checkbox, Collapse, Input, Modal, Space, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import { Field, FieldGrid, Panel, PanelBody, Section, KeyValueEditor } from '@/shell/components/primitives.tsx'
import { emptyRule, type PolicyDraft, type PolicyType, type RuleDraft } from '../domain/policy-form'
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
      content: `已填写的${removed.map((type) => (type === 'Ingress' ? '入站' : '出站')).join('、')}规则将被移除；确定继续吗？`,
      okText: '移除规则',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => update({ policyTypes: next, ...cleared }),
    })
  }

  return (
    <div className="grid gap-5" data-testid="policy-form">
      <Section title="基本信息" className="grid gap-3">
        <FieldGrid>
          <Field label="名称">
            <Input
              value={draft.name}
              disabled={disabled || mode !== 'create'}
              placeholder="策略名称"
              onChange={(event) => update({ name: event.target.value })}
            />
          </Field>
          <Field label="命名空间">
            <Input value={draft.namespace} disabled />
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
      </Section>

      <Section title="Pod 选择器" description="留空表示选中命名空间内全部 Pod；多个键值之间是“与”的关系。" className="grid gap-2">
        <KeyValueEditor
          size="small"
          entries={draft.podSelector}
          disabled={disabled}
          keyPlaceholder="标签键"
          addLabel="添加选择器标签"
          onChange={(podSelector) => update({ podSelector })}
        />
      </Section>

      <Section title="策略类型" className="grid gap-2">
        <Checkbox.Group
          value={draft.policyTypes}
          disabled={disabled}
          options={[
            { label: '入站（Ingress）', value: 'Ingress' },
            { label: '出站（Egress）', value: 'Egress' },
          ]}
          onChange={(values) => changePolicyTypes(values as PolicyType[])}
        />
      </Section>

      {(['ingress', 'egress'] as const).map((direction) => {
        const enabled = draft.policyTypes.includes(typeFor(direction))
        return (
          <Section
            key={direction}
            title={direction === 'ingress' ? '入站规则' : '出站规则'}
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
                  : `未启用${direction === 'ingress' ? '入站（Ingress）' : '出站（Egress）'}策略类型；添加规则时会自动勾选。`}
              </Typography.Text>
            ) : draft[direction].length === 0 ? (
              <Typography.Text type="secondary">
                没有{direction === 'ingress' ? '入站' : '出站'}规则：在对应类型下表示拒绝全部{direction === 'ingress' ? '入站' : '出站'}。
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
      {disabled || mode === 'delete' ? (
        <Space>
          <Typography.Text type="secondary">当前表单不可编辑。</Typography.Text>
        </Space>
      ) : null}
    </div>
  )
}
