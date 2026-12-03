import { Button, Checkbox, Input, Space, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import { emptyRule, type PolicyDraft, type PolicyType, type RuleDraft } from '../domain/policy-form'
import { KeyValueEditor } from './KeyValueEditor'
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

  return (
    <div className="grid gap-5" data-testid="policy-form">
      <section className="grid gap-3">
        <Typography.Title level={5}>基本信息</Typography.Title>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1">
            <Typography.Text type="secondary">名称</Typography.Text>
            <Input
              value={draft.name}
              disabled={disabled || mode !== 'create'}
              placeholder="策略名称"
              onChange={(event) => update({ name: event.target.value })}
            />
          </label>
          <label className="grid gap-1">
            <Typography.Text type="secondary">命名空间</Typography.Text>
            <Input value={draft.namespace} disabled />
          </label>
        </div>
        <div className="grid gap-1">
          <Typography.Text type="secondary">标签</Typography.Text>
          <KeyValueEditor entries={draft.labels} disabled={disabled} addLabel="添加标签" onChange={(labels) => update({ labels })} />
        </div>
        <div className="grid gap-1">
          <Typography.Text type="secondary">注解</Typography.Text>
          <KeyValueEditor
            entries={draft.annotations}
            disabled={disabled}
            addLabel="添加注解"
            onChange={(annotations) => update({ annotations })}
          />
        </div>
      </section>

      <section className="grid gap-2">
        <Typography.Title level={5}>Pod 选择器</Typography.Title>
        <Typography.Text type="secondary">留空表示选中命名空间内全部 Pod；多个键值之间是“与”的关系。</Typography.Text>
        <KeyValueEditor
          entries={draft.podSelector}
          disabled={disabled}
          keyPlaceholder="标签键"
          addLabel="添加选择器标签"
          onChange={(podSelector) => update({ podSelector })}
        />
      </section>

      <section className="grid gap-2">
        <Typography.Title level={5}>策略类型</Typography.Title>
        <Checkbox.Group
          value={draft.policyTypes}
          disabled={disabled}
          options={['Ingress', 'Egress'] satisfies PolicyType[]}
          onChange={(values) => update({ policyTypes: values as PolicyType[] })}
        />
      </section>

      {(['ingress', 'egress'] as const).map((direction) => (
        <section key={direction} className="grid gap-3">
          <div className="flex items-center justify-between gap-3">
            <Typography.Title level={5} className="!mb-0">
              {direction === 'ingress' ? '入站规则' : '出站规则'}
            </Typography.Title>
            <Button
              size="small"
              icon={<Plus size={14} />}
              disabled={disabled}
              onClick={() => update({ [direction]: [...draft[direction], emptyRule()] })}
            >
              添加{direction === 'ingress' ? '入站' : '出站'}规则
            </Button>
          </div>
          {draft[direction].length === 0 ? (
            <Typography.Text type="secondary">
              没有{direction === 'ingress' ? '入站' : '出站'}规则：在对应类型下表示拒绝全部{direction === 'ingress' ? '入站' : '出站'}。
            </Typography.Text>
          ) : null}
          {draft[direction].map((rule, index) => (
            <div key={`${direction}-${index}`} className="rounded border border-[var(--color-line-soft)] p-3">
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
              <RuleEditor rule={rule} direction={direction} disabled={disabled} onChange={(next) => updateRule(direction, index, next)} />
            </div>
          ))}
        </section>
      ))}
      {(disabled || mode === 'delete') && (
        <Space>
          <Typography.Text type="secondary">当前表单不可编辑。</Typography.Text>
        </Space>
      )}
    </div>
  )
}
