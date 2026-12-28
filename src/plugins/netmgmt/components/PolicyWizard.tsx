import { useMessage } from '@/shell/i18n/messages'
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
  const msg = useMessage()

  const { values, plan, items, restrictions, options, selection, unavailable, loading, stale } = wizard
  const { isolate, direction, port, protocol, replace } = values
  const ingress = direction === 'ingress'
  const label = ingress ? msg('入站') : msg('出站')
  const { subject, peer, draft } = plan
  const { namespace } = draft
  const change: Wizard['change'] = (patch) => {
    onChange()
    wizard.change(patch)
  }
  const workload = (field: 'from' | 'to') => {
    const ref = values[field]
    const protectedSide = (field === 'to') === ingress
    const role = field === 'from' ? msg('来源工作负载') : msg('目标工作负载')
    const selected = protectedSide ? subject : peer
    const hint = selected?.item ? (
      selected.item.pods.length +
      (' ' + msg('个 Pod ·') + ' ') +
      selected.labels.map(({ key, value }) => key + '=' + value).join(' ' + msg('且') + ' ')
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
          placeholder={field === 'from' ? msg('选择来源工作负载') : msg('选择目标工作负载')}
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
              { label: msg('允许访问'), value: 'access' },
              { label: msg('入站隔离'), value: 'isolate' },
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
            {msg('刷新候选')}
          </Button>
        }
        className="grid min-w-0 grid-cols-1 gap-3"
      >
        {unavailable || (!loading && !local.length) ? (
          <Alert
            showIcon
            type="warning"
            title={unavailable ? msg('未能读取工作负载') : msg('当前命名空间没有可选工作负载')}
            description={
              wizard.canTransfer
                ? msg('请检查 Pod 和读取权限后刷新候选，或通过表单模式或 JSON 模式编写策略。')
                : msg('请检查 Pod 和读取权限后刷新候选。无法核对选择范围时，可清空向导后使用表单或 JSON 模式。')
            }
          />
        ) : null}
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
          {isolate ? null : workload('from')}
          {workload('to')}
          {isolate ? null : (
            <div className="flex items-start gap-2">
              <Field label={msg('协议')}>
                <Select
                  className="w-24"
                  aria-label={msg('协议')}
                  value={protocol}
                  disabled={disabled}
                  options={protocols.map((value) => ({ value, label: value }))}
                  onChange={(next: PortDraft['protocol']) => change({ protocol: next })}
                />
              </Field>
              <Field
                className="min-w-0 flex-1"
                label={msg('目标端口')}
                hint={
                  port && portProblem(port) ? (
                    <Typography.Text type="warning">{portProblem(port, msg('目标端口'))}</Typography.Text>
                  ) : undefined
                }
              >
                <Input
                  aria-label={msg('目标端口')}
                  placeholder={msg('1–65535 或端口名')}
                  disabled={disabled}
                  value={port}
                  onChange={({ target }) => change({ port: target.value })}
                />
              </Field>
            </div>
          )}
        </div>
        {unresolved ? (
          <Typography.Text type="warning">{msg('部分目标 Pod 未声明此协议的命名端口，请检查容器端口或改用端口号。')}</Typography.Text>
        ) : null}
        {suggestions.length && !isolate ? (
          <Space wrap size="small">
            <Typography.Text type="secondary">{msg('目标容器声明的 {{0}} 端口', protocol)}</Typography.Text>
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
          <Field label={msg('策略方向')}>
            <Select
              aria-label={msg('策略方向')}
              value={direction}
              disabled={disabled || isolate}
              options={[
                { label: msg('限制目标入站'), value: 'ingress', disabled: !!values.to && values.to.namespace !== namespace },
                { label: msg('限制来源出站'), value: 'egress', disabled: !!values.from && values.from.namespace !== namespace },
              ]}
              onChange={(next: RuleDirection) => change({ direction: next })}
            />
          </Field>
          <Field label={msg('策略名称')}>
            <PolicyNameInput
              placeholder={msg('根据所选路径生成，可修改')}
              disabled={disabled || update}
              value={update ? (selection?.policy.name ?? '') : draft.name}
              onChange={(name) => change({ name })}
            />
          </Field>
        </FieldGrid>
        {wizard.duplicate ? <Typography.Text type="warning">{msg('已有同名策略，请改用其他名称或编辑原策略。')}</Typography.Text> : null}
        <Typography.Text type="secondary">
          {subject.item ? msg('限制 {{0}} 的{{1}}，按标签匹配当前及后续 Pod。', formatWorkload(subject.item.workload), label) : ''}
          {isolate
            ? msg('此策略没有入站允许规则，其他策略已有的许可仍然有效。')
            : ingress
              ? msg('一次只更改一端，连接还需来源出站允许。')
              : msg('一次只更改一端，连接还需目标入站允许。')}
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
                  ? msg('这是该工作负载的第一条{{0}}限制', label)
                  : msg('其中 {{0}} 个 Pod 将首次受到{{1}}限制', restrictions.first, label)
              }
              description={msg('未被同方向规则允许的其他访问可能中断，请仔细核对预览。')}
            />
          ) : !restrictions ? (
            <Alert
              showIcon
              type="warning"
              title={msg('无法判断已有的{{0}}限制', label)}
              description={msg('请刷新策略数据并在预览中核对可能中断的访问。')}
            />
          ) : null}
          {other?.length ? (
            <Typography.Text type="secondary" className="break-all">
              {msg(
                '另有 {{0}} 条{{1}}策略适用于部分或全部所选 Pod，同方向的许可取并集。{{2}}',
                other.length,
                label,
                other.map((p) => p.name).join(msg('、')),
              )}
            </Typography.Text>
          ) : null}
        </>
      ) : null}
      {options.length || update ? (
        <Section title={msg('原来的访问还要保留吗？')} className="grid min-w-0 grid-cols-1 gap-2">
          {options.length === 1 ? <Typography.Text className="break-all">{options[0].label}</Typography.Text> : null}
          <Radio.Group
            value={update ? 'replace' : 'keep'}
            disabled={disabled}
            onChange={({ target }) =>
              change({ replace: target.value === 'replace' ? (options.length === 1 ? options[0].key : 'choose-rule') : undefined })
            }
          >
            <Radio value="keep">{msg('保留原访问')}</Radio>
            <Radio value="replace" disabled={!options.length}>
              {msg('替换原规则')}
            </Radio>
          </Radio.Group>
          {options.length > 1 || (update && !selection && options.length) ? (
            <Select
              aria-label={msg('要替换的规则')}
              disabled={disabled || !update}
              value={selection?.key}
              placeholder={update ? msg('请选择要替换的规则') : msg('选择替换原规则后指定要替换的许可')}
              options={options.map((item) => ({ value: item.key, label: item.label }))}
              onChange={(key) => change({ replace: key })}
            />
          ) : null}
          <Typography.Text type={update ? 'warning' : 'secondary'} className="break-all">
            {update ? msg('仅更新所选规则，其他规则和标签不变。原来的访问可能中断。') : msg('新建一条策略，保留其他策略中的许可。')}
          </Typography.Text>
          {stale && !loading && replace !== 'choose-rule' ? (
            <Alert
              showIcon
              type="warning"
              title={msg('无法核对原规则或版本已变化')}
              description={msg('请刷新候选并重新选择要替换的规则。')}
            />
          ) : null}
        </Section>
      ) : null}
    </div>
  )
}
