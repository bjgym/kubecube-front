import { Alert, Button, Input, Radio, Select, Space, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { Field, FieldGrid, Section } from '@/shell/components/primitives.tsx'
import { protocols } from '../domain/diagnosis'
import { formatWorkload } from '../domain/format'
import { nodeId } from '../domain/paths'
import { portProblem, type PortDraft, type RuleDirection } from '../domain/policy-form'
import type { usePolicyWizard } from '../usePolicyWizard'
import { PolicyNameInput } from './PolicyNameInput'

type Wizard = ReturnType<typeof usePolicyWizard>

export function PolicyWizard({
  wizard,
  disabled,
  onChange,
  onRefresh,
}: {
  wizard: Wizard
  disabled: boolean
  onChange: () => void
  onRefresh: () => void
}) {
  const { values, plan, items, restrictions, options, selection, unavailable, loading, stale } = wizard
  const { isolate, direction, port, protocol, replace } = values
  const ingress = direction === 'ingress'
  const label = ingress ? '入站' : '出站'
  const { subject, peer, draft } = plan
  const { namespace } = draft
  const change: Wizard['change'] = (patch) => {
    onChange()
    wizard.change(patch)
  }
  const workload = (field: 'from' | 'to') => {
    const ref = values[field]
    const protectedSide = (field === 'to') === ingress
    const role = field === 'from' ? '来源工作负载' : '目标工作负载'
    const selected = protectedSide ? subject : peer
    const hint = selected?.item ? (
      selected.item.pods.length + ' 个 Pod · ' + selected.labels.map(({ key, value }) => key + '=' + value).join(' 且 ')
    ) : ref && !loading ? (
      <Typography.Text type="warning">{selected?.error}</Typography.Text>
    ) : undefined
    const choices = items.filter((item) => !protectedSide || item.workload.namespace === namespace)
    return (
      <Field className="min-w-0 break-all" label={role} hint={hint}>
        <Select
          aria-label={role}
          showSearch={{ optionFilterProp: 'label' }}
          loading={loading}
          value={ref ? nodeId(ref) : undefined}
          placeholder={'选择' + role}
          disabled={disabled}
          options={choices.map((item) => ({ value: nodeId(item.workload), label: formatWorkload(item.workload) }))}
          onChange={(key) => change({ [field]: items.find((item) => nodeId(item.workload) === key)?.workload })}
        />
      </Field>
    )
  }
  const destination = (ingress ? subject : peer)?.item
  const suggestions = [
    ...new Set(
      destination?.pods
        .flatMap((pod) => pod.containerPorts)
        .filter((entry) => entry.protocol === protocol && entry.port > 0 && entry.port <= 65535)
        .flatMap((entry) => (entry.name ? [String(entry.port), entry.name] : [String(entry.port)])),
    ),
  ]
  const unresolved =
    !isolate &&
    !portProblem(port) &&
    !/^\d+$/.test(port.trim()) &&
    destination?.pods.some((pod) => !pod.containerPorts.some((entry) => entry.name === port.trim() && entry.protocol === protocol))
  const other = restrictions?.policies.filter((policy) => policy.uid !== selection?.policy.uid)
  const local = items.filter((item) => item.workload.namespace === namespace)
  const update = !!values.replace
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3" data-testid="policy-form">
      <Section
        title={
          <Radio.Group
            buttonStyle="solid"
            optionType="button"
            disabled={disabled}
            value={isolate ? 'isolate' : 'access'}
            onChange={({ target }) =>
              change(
                target.value === 'isolate'
                  ? { isolate: true, direction: 'ingress', to: values.to?.namespace === namespace ? values.to : undefined }
                  : { isolate: false },
              )
            }
            options={[
              { label: '允许访问', value: 'access' },
              { label: '入站隔离', value: 'isolate' },
            ]}
          />
        }
        extra={
          <Button
            size="small"
            disabled={disabled}
            icon={<RefreshCw size={14} />}
            loading={loading}
            onClick={() => {
              onRefresh()
              wizard.refresh()
            }}
          >
            刷新候选
          </Button>
        }
        className="grid min-w-0 grid-cols-1 gap-3"
      >
        {unavailable || (!loading && !local.length) ? (
          <Alert
            showIcon
            type="warning"
            title={unavailable ? '未能读取工作负载' : '当前命名空间没有可选工作负载'}
            description={
              wizard.canTransfer
                ? '请检查 Pod 和读取权限后刷新候选，或通过表单模式或 JSON 模式编写策略。'
                : '请检查 Pod 和读取权限后刷新候选。无法核对选择范围时，可清空向导后使用表单或 JSON 模式。'
            }
          />
        ) : null}
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
          {isolate ? null : workload('from')}
          {workload('to')}
          {isolate ? null : (
            <div className="flex items-start gap-2">
              <Field label="协议">
                <Select
                  className="w-24"
                  aria-label="协议"
                  value={protocol}
                  disabled={disabled}
                  options={protocols.map((value) => ({ value, label: value }))}
                  onChange={(next: PortDraft['protocol']) => change({ protocol: next })}
                />
              </Field>
              <Field
                className="min-w-0 flex-1"
                label="目标端口"
                hint={port && portProblem(port) ? <Typography.Text type="warning">目标端口{portProblem(port)}</Typography.Text> : undefined}
              >
                <Input
                  aria-label="目标端口"
                  placeholder="1–65535 或端口名"
                  disabled={disabled}
                  value={port}
                  onChange={({ target }) => change({ port: target.value })}
                />
              </Field>
            </div>
          )}
        </div>
        {unresolved ? (
          <Typography.Text type="warning">部分目标 Pod 未声明此协议的命名端口，请检查容器端口或改用端口号。</Typography.Text>
        ) : null}
        {suggestions.length && !isolate ? (
          <Space wrap size="small">
            <Typography.Text type="secondary">目标容器声明的 {protocol} 端口</Typography.Text>
            {suggestions.map((value) => (
              <Button
                key={value}
                size="small"
                disabled={disabled || String(value) === port}
                onClick={() => change({ port: String(value) })}
              >
                {value}
              </Button>
            ))}
          </Space>
        ) : null}
        <FieldGrid>
          <Field label="策略方向">
            <Select
              aria-label="策略方向"
              value={direction}
              disabled={disabled || isolate}
              options={[
                { label: '限制目标入站', value: 'ingress', disabled: !!values.to && values.to.namespace !== namespace },
                { label: '限制来源出站', value: 'egress', disabled: !!values.from && values.from.namespace !== namespace },
              ]}
              onChange={(next: RuleDirection) => change({ direction: next })}
            />
          </Field>
          <Field label="策略名称">
            <PolicyNameInput
              placeholder="根据所选路径生成，可修改"
              disabled={disabled || update}
              value={update ? (selection?.policy.name ?? '') : draft.name}
              onChange={(name) => change({ name })}
            />
          </Field>
        </FieldGrid>
        {wizard.duplicate ? <Typography.Text type="warning">已有同名策略，请改用其他名称或编辑原策略。</Typography.Text> : null}
        <Typography.Text type="secondary">
          {subject.item ? '限制 ' + formatWorkload(subject.item.workload) + ' 的' + label + '，按标签匹配当前及后续 Pod。' : ''}
          {isolate
            ? '此策略没有入站允许规则，其他策略已有的许可仍然有效。'
            : '一次只更改一端，连接还需' + (ingress ? '来源出站' : '目标入站') + '允许。'}
        </Typography.Text>
      </Section>
      {subject.item && !loading ? (
        <>
          {restrictions?.first ? (
            <Alert
              showIcon
              type="warning"
              title={
                restrictions.first === subject.item.pods.length
                  ? '这是该工作负载的第一条' + label + '限制'
                  : '其中 ' + restrictions.first + ' 个 Pod 将首次受到' + label + '限制'
              }
              description="未被同方向规则允许的其他访问可能中断，请仔细核对预览。"
            />
          ) : !restrictions ? (
            <Alert
              showIcon
              type="warning"
              title={'无法判断已有的' + label + '限制'}
              description="请刷新策略数据并在预览中核对可能中断的访问。"
            />
          ) : null}
          {other?.length ? (
            <Typography.Text type="secondary" className="break-all">
              另有 {other.length} 条{label}策略适用于部分或全部所选 Pod，同方向的许可取并集。{other.map((p) => p.name).join('、')}
            </Typography.Text>
          ) : null}
        </>
      ) : null}
      {options.length || update ? (
        <Section title="原来的访问还要保留吗？" className="grid min-w-0 grid-cols-1 gap-2">
          {options.length === 1 ? <Typography.Text className="break-all">{options[0].label}</Typography.Text> : null}
          <Radio.Group
            value={update ? 'replace' : 'keep'}
            disabled={disabled}
            onChange={({ target }) =>
              change({ replace: target.value === 'replace' ? (options.length === 1 ? options[0].key : 'choose-rule') : undefined })
            }
          >
            <Radio value="keep">保留原访问</Radio>
            <Radio value="replace" disabled={!options.length}>
              替换原规则
            </Radio>
          </Radio.Group>
          {options.length > 1 || (update && !selection && options.length) ? (
            <Select
              aria-label="要替换的规则"
              disabled={disabled || !update}
              value={selection?.key}
              placeholder={update ? '请选择要替换的规则' : '选择替换原规则后指定要替换的许可'}
              options={options.map((item) => ({ value: item.key, label: item.label }))}
              onChange={(key) => change({ replace: key })}
            />
          ) : null}
          <Typography.Text type={update ? 'warning' : 'secondary'} className="break-all">
            {update ? '仅更新所选规则，其他规则和标签不变。原来的访问可能中断。' : '新建一条策略，保留其他策略中的许可。'}
          </Typography.Text>
          {stale && !loading && replace !== 'choose-rule' ? (
            <Alert showIcon type="warning" title="无法核对原规则或版本已变化" description="请刷新候选并重新选择要替换的规则。" />
          ) : null}
        </Section>
      ) : null}
    </div>
  )
}
