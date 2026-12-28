import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Switch, Tag, Typography, message } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentSandboxEgressRule } from '@/types/agent'
import type { ResourceGroup } from '@/types/agent'
import { Card, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'

interface EgressRow {
  id: number
  kind: 'group' | 'cidr'
  cidr: string
  ports: string
  protocols: Array<'TCP' | 'UDP' | 'SCTP'>
}

function egressRowsOf(egress?: AgentSandboxEgressRule[]): EgressRow[] {
  return (egress || []).map((rule, index) => ({
    id: index + 1,
    kind: rule.groupNamespace ? 'group' : 'cidr',
    cidr: rule.cidr || '',
    ports: (rule.ports || []).join(', '),
    protocols: rule.protocols || [],
  }))
}

function parsePorts(value: string): number[] | null {
  const ports: number[] = []
  for (const token of value.split(/[,，\s]+/).filter(Boolean)) {
    const port = Number(token)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    ports.push(port)
  }
  return ports
}

function networkSummary(
  policy: { spec?: { dnsAllowed?: boolean; allowAllEgress?: boolean; egress?: AgentSandboxEgressRule[] } } | null,
): string {
  if (!policy) return msg('默认拒绝：只允许集群 DNS，沙箱无法访问组外网络')
  const spec = policy.spec || {}
  if (spec.allowAllEgress) return msg('允许全部出站（高风险）')
  const parts = [
    ...(spec.dnsAllowed ? [msg('集群 DNS')] : []),
    ...(spec.egress || []).map((rule) => {
      const destination = rule.groupNamespace ? msg('资源组命名空间') : rule.cidr || msg('未知目标')
      const ports = rule.ports?.length ? `:${rule.ports.join(',')}` : ''
      return `${destination}${ports}`
    }),
  ]
  return parts.length ? msg('默认拒绝；允许 {{0}}', parts.join(msg('、'))) : msg('默认拒绝：不允许任何出站')
}

/**
 * The egress reach of the sandboxes this group creates. The object is its own
 * CRD; this panel is the group-shaped way to configure it, with presets for
 * the common choices and explicit CIDR rows for an exact allow-list.
 */
export function GroupSandboxNetwork({ api, group, cluster }: { api: AgentApi; group: ResourceGroup; cluster: string }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const [open, setOpen] = useState(false)
  const [dnsAllowed, setDnsAllowed] = useState(false)
  const [allowAllEgress, setAllowAllEgress] = useState(false)
  const [rows, setRows] = useState<EgressRow[]>([])
  const [nextId, setNextId] = useState(1)
  const key = ['agent', 'sandbox-network', namespace, group.metadata.name, cluster] as const
  const policy = useQuery({
    queryKey: key,
    queryFn: () => api.getSandboxNetworkPolicy(namespace, group.metadata.name, cluster),
    enabled: Boolean(namespace),
  })
  const invalidate = () => queryClient.invalidateQueries({ queryKey: key })
  const save = useMutation({
    mutationFn: async () => {
      const egress: AgentSandboxEgressRule[] = []
      for (const [index, row] of rows.entries()) {
        const ports = parsePorts(row.ports)
        if (ports === null) throw new Error(msg('第 {{0}} 条出站规则的端口请写成 1-65535 的数字，用逗号分隔', index + 1))
        if (row.kind === 'cidr' && !row.cidr.trim()) throw new Error(msg('第 {{0}} 条出站规则缺少 CIDR', index + 1))
        egress.push({
          ...(row.kind === 'group' ? { groupNamespace: true } : { cidr: row.cidr.trim() }),
          ...(ports.length ? { ports } : {}),
          ...(row.protocols.length ? { protocols: row.protocols } : {}),
        })
      }
      return api.putSandboxNetworkPolicy(namespace, group.metadata.name, { dnsAllowed, allowAllEgress, egress }, cluster)
    },
    onSuccess: () => {
      void message.success(msg('沙箱网络策略已保存'))
      void invalidate()
      setOpen(false)
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const remove = useMutation({
    mutationFn: () => api.deleteSandboxNetworkPolicy(namespace, group.metadata.name, cluster),
    onSuccess: () => {
      void message.success(msg('已恢复默认拒绝策略'))
      void invalidate()
      setOpen(false)
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const ready = policy.isSuccess && !policy.isFetching
  const [undo, setUndo] = useState<() => void>()
  const edit = () => {
    if (!ready) return
    setUndo(undefined)
    const current = policy.data || null
    setDnsAllowed(Boolean(current?.spec?.dnsAllowed))
    setAllowAllEgress(Boolean(current?.spec?.allowAllEgress))
    const initial = egressRowsOf(current?.spec?.egress)
    setRows(initial)
    setNextId(initial.length + 1)
    setOpen(true)
  }
  const addRow = () => {
    setRows((current) => [...current, { id: nextId, kind: 'cidr', cidr: '', ports: '', protocols: [] }])
    setNextId((value) => value + 1)
  }
  const patchRow = (id: number, patch: Partial<EgressRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  const preset = (name: 'closed' | 'group' | 'all') => {
    setUndo(() => () => {
      setRows(rows)
      setAllowAllEgress(allowAllEgress)
      setDnsAllowed(dnsAllowed)
      setUndo(undefined)
    })
    if (name === 'closed') {
      setDnsAllowed(false)
      setAllowAllEgress(false)
      setRows([])
    } else if (name === 'group') {
      setDnsAllowed(true)
      setAllowAllEgress(false)
      setRows([{ id: nextId, kind: 'group', cidr: '', ports: '', protocols: [] }])
      setNextId((value) => value + 1)
    } else {
      setDnsAllowed(true)
      setAllowAllEgress(true)
      setRows([])
    }
  }

  return (
    <>
      <Panel className="mb-4" data-test="group-sandbox-network">
        <PanelBody>
          <Section
            title={msg('沙箱网络')}
            description={msg('限制沙箱对组外网络的访问：入站始终拒绝，出站默认拒绝；可明确放行 DNS、资源组命名空间或指定 CIDR。')}
            extra={
              <div className="flex items-center gap-2">
                <Button size="small" icon={<RefreshCw size={14} />} loading={policy.isFetching} onClick={() => void policy.refetch()}>
                  {msg('刷新')}
                </Button>
                <Button size="small" type="primary" disabled={!ready} onClick={edit} data-test="configure-sandbox-network">
                  {msg('配置网络')}
                </Button>
              </div>
            }
          >
            {policy.isError ? (
              <Alert
                className="mb-3"
                type="error"
                showIcon
                title={msg('沙箱网络策略加载失败')}
                description={userFacingError(policy.error)}
              />
            ) : null}
            <Card tone="sunken" className="flex flex-wrap items-center gap-2" data-test="sandbox-network-summary">
              <Typography.Text type="secondary" className="text-xs">
                {msg('当前配置')}
              </Typography.Text>
              <Typography.Text strong type={policy.data?.spec?.allowAllEgress ? 'danger' : undefined}>
                {policy.isLoading ? msg('读取中…') : ready ? networkSummary(policy.data || null) : msg('未取得当前策略')}
              </Typography.Text>
            </Card>
          </Section>
        </PanelBody>
      </Panel>
      {open ? (
        <Modal
          open
          title={msg('配置沙箱网络 · {{0}}', group.metadata.name)}
          onCancel={() => setOpen(false)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {policy.data ? (
                  <Popconfirm
                    title={msg('恢复默认拒绝策略？')}
                    description={msg('删除自定义策略后，新创建的沙箱回到默认拒绝，只允许集群 DNS。')}
                    okText={msg('恢复默认')}
                    okButtonProps={{ danger: true }}
                    cancelText={msg('取消')}
                    disabled={!ready}
                    onConfirm={() => ready && remove.mutate()}
                  >
                    <Button danger loading={remove.isPending} data-test="reset-sandbox-network">
                      {msg('恢复默认')}
                    </Button>
                  </Popconfirm>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button onClick={() => setOpen(false)}>{msg('取消')}</Button>
                <Button
                  type="primary"
                  loading={save.isPending}
                  disabled={!ready}
                  onClick={() => ready && save.mutate()}
                  data-test="save-sandbox-network"
                >
                  {msg('保存')}
                </Button>
              </div>
            </div>
          }
          width={760}
          destroyOnHidden
        >
          <Typography.Paragraph type="secondary">
            {msg('修改只影响新创建或重新调谐的沙箱；正在运行的沙箱会在控制器下一次巡检时更新策略。')}
          </Typography.Paragraph>
          <div className="mb-3 flex flex-wrap gap-2">
            <span>
              {msg('预设将替换')} {rows.length} {msg('条规则。完全隔离也会关闭 DNS。')}
            </span>
            {undo && <Button onClick={undo}>{msg('撤销预设')}</Button>}
            <Button size="small" onClick={() => preset('closed')} data-test="sandbox-preset-closed">
              {msg('完全隔离')}
            </Button>
            <Button size="small" onClick={() => preset('group')} data-test="sandbox-preset-group">
              {msg('允许访问组所在命名空间与 DNS')}
            </Button>
            <Button size="small" danger onClick={() => preset('all')} data-test="sandbox-preset-all">
              {msg('允许全部出站')}
            </Button>
          </div>
          {allowAllEgress ? (
            <Alert
              className="mb-3"
              type="error"
              showIcon
              title={msg('沙箱可访问任意外部网络')}
              description={msg('允许全部出站会失去沙箱隔离；仅建议在受控开发环境中使用。')}
            />
          ) : null}
          <Form layout="vertical">
            <div className="mb-3 flex flex-wrap items-center gap-6">
              <Form.Item label={msg('允许集群 DNS')} className="!mb-0">
                <Switch checked={dnsAllowed} onChange={setDnsAllowed} data-test="sandbox-dns-allowed" />
              </Form.Item>
              <Form.Item label={msg('允许全部出站')} className="!mb-0">
                <Switch checked={allowAllEgress} onChange={setAllowAllEgress} data-test="sandbox-allow-all" />
              </Form.Item>
            </div>
            <div className="mb-2 flex items-center justify-between">
              <Typography.Text strong>{msg('明确放行的出站规则')}</Typography.Text>
              <Button size="small" icon={<Plus size={14} />} onClick={addRow} disabled={allowAllEgress} data-test="sandbox-add-egress">
                {msg('添加规则')}
              </Button>
            </div>
            {!rows.length && !allowAllEgress ? (
              <Alert
                className="mb-3"
                type="info"
                showIcon
                title={msg('没有放行规则')}
                description={msg('沙箱将无法访问任何外部网络或组内命名空间。')}
              />
            ) : null}
            {rows.map((row, index) => (
              <div
                key={row.id}
                className="mb-2 grid items-start gap-2 rounded-sm border border-line-soft p-2 md:grid-cols-[130px_1fr_140px_210px_32px]"
              >
                <Select
                  value={row.kind}
                  disabled={allowAllEgress}
                  options={[
                    { value: 'cidr', label: 'CIDR' },
                    { value: 'group', label: msg('资源组命名空间') },
                  ]}
                  onChange={(value) => patchRow(row.id, { kind: value as EgressRow['kind'] })}
                  aria-label={msg('第 {{0}} 条出站规则目标类型', index + 1)}
                />
                {row.kind === 'cidr' ? (
                  <Input
                    placeholder="10.0.0.0/8"
                    value={row.cidr}
                    disabled={allowAllEgress}
                    onChange={(event) => patchRow(row.id, { cidr: event.target.value })}
                    aria-label={msg('第 {{0}} 条出站规则 CIDR', index + 1)}
                  />
                ) : (
                  <Typography.Text type="secondary" className="self-center text-xs">
                    {msg('允许该资源组所在命名空间')}
                  </Typography.Text>
                )}
                <Input
                  placeholder={msg('端口，如 443, 8080')}
                  value={row.ports}
                  disabled={allowAllEgress}
                  onChange={(event) => patchRow(row.id, { ports: event.target.value })}
                  aria-label={msg('第 {{0}} 条出站规则端口', index + 1)}
                />
                <Select
                  mode="multiple"
                  placeholder={msg('协议（全部）')}
                  value={row.protocols}
                  disabled={allowAllEgress}
                  options={[
                    { value: 'TCP', label: 'TCP' },
                    { value: 'UDP', label: 'UDP' },
                    { value: 'SCTP', label: 'SCTP' },
                  ]}
                  onChange={(values) => patchRow(row.id, { protocols: values })}
                  aria-label={msg('第 {{0}} 条出站规则协议', index + 1)}
                />
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<Trash2 size={14} />}
                  disabled={allowAllEgress}
                  onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                  aria-label={msg('删除第 {{0}} 条出站规则', index + 1)}
                />
              </div>
            ))}
          </Form>
          <div className="mt-3 flex flex-wrap gap-1">
            <Tag>{msg('入站始终拒绝')}</Tag>
            <Tag>{msg('出站默认拒绝')}</Tag>
            <Tag>{msg('策略以 NetworkPolicy 落地')}</Tag>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
