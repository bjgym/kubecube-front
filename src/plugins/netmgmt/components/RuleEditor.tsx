import { Button, Input, Select, Space, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import { Panel, PanelBody, RowGrid, KeyValueEditor } from '@/shell/components/primitives.tsx'
import { emptyPeer, emptyPort, type PeerType, type PortDraft, type RuleDirection, type RuleDraft } from '../domain/policy-form'

const peerTypes: Array<{ value: PeerType; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'namespace', label: '命名空间标签' },
  { value: 'pod', label: 'Pod 标签' },
  { value: 'ipblock', label: 'IP 段' },
]

const protocols: Array<PortDraft['protocol']> = ['TCP', 'UDP', 'SCTP']

export function RuleEditor({
  rule,
  direction,
  disabled,
  onChange,
}: {
  rule: RuleDraft
  direction: RuleDirection
  disabled?: boolean
  onChange: (rule: RuleDraft) => void
}) {
  const peerLabel = direction === 'ingress' ? '来源' : '目标'
  const updatePeer = (index: number, patch: Partial<RuleDraft['peers'][number]>) => {
    onChange({ ...rule, peers: rule.peers.map((peer, current) => (current === index ? { ...peer, ...patch } : peer)) })
  }
  const updatePort = (index: number, patch: Partial<PortDraft>) => {
    onChange({ ...rule, ports: rule.ports.map((port, current) => (current === index ? { ...port, ...patch } : port)) })
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Typography.Text strong>{peerLabel}</Typography.Text>
        {rule.peers.map((peer, index) => (
          <Panel key={index}>
            <PanelBody>
              <div className="flex items-start gap-2">
                <Select
                  size="small"
                  value={peer.type}
                  options={peerTypes}
                  disabled={disabled}
                  className="min-w-32"
                  onChange={(type: PeerType) =>
                    updatePeer(index, {
                      ...emptyPeer(type),
                      namespaceLabels: peer.namespaceLabels,
                      podLabels: peer.podLabels,
                      cidr: peer.cidr,
                      except: peer.except,
                    })
                  }
                />
                <div className="min-w-0 flex-1">
                  {peer.type === 'namespace' ? (
                    <KeyValueEditor
                      size="small"
                      entries={peer.namespaceLabels}
                      onChange={(namespaceLabels) => updatePeer(index, { namespaceLabels })}
                      disabled={disabled}
                      keyPlaceholder="命名空间标签键"
                      addLabel="添加命名空间标签"
                    />
                  ) : peer.type === 'pod' ? (
                    <KeyValueEditor
                      size="small"
                      entries={peer.podLabels}
                      onChange={(podLabels) => updatePeer(index, { podLabels })}
                      disabled={disabled}
                      keyPlaceholder="Pod 标签键"
                      addLabel="添加 Pod 标签"
                    />
                  ) : peer.type === 'ipblock' ? (
                    <Space.Compact className="w-full">
                      <Input
                        size="small"
                        value={peer.cidr}
                        placeholder="CIDR，例如 10.0.0.0/8"
                        disabled={disabled}
                        onChange={(event) => updatePeer(index, { cidr: event.target.value })}
                      />
                      <Input
                        size="small"
                        value={peer.except}
                        placeholder="except 段（逗号分隔，可选）"
                        disabled={disabled}
                        onChange={(event) => updatePeer(index, { except: event.target.value })}
                      />
                    </Space.Compact>
                  ) : (
                    <Typography.Text type="secondary">允许{peerLabel}为全部对象</Typography.Text>
                  )}
                </div>
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<X size={14} />}
                  disabled={disabled}
                  aria-label={`移除${peerLabel}`}
                  onClick={() => onChange({ ...rule, peers: rule.peers.filter((_item, current) => current !== index) })}
                />
              </div>
            </PanelBody>
          </Panel>
        ))}
        <Button
          size="small"
          icon={<Plus size={14} />}
          disabled={disabled}
          onClick={() => onChange({ ...rule, peers: [...rule.peers, emptyPeer()] })}
        >
          添加{peerLabel}
        </Button>
      </div>

      <div className="grid gap-2">
        <Typography.Text strong>端口（不添加表示全部端口）</Typography.Text>
        {rule.ports.map((port, index) => (
          <RowGrid key={index}>
            <Select
              size="small"
              value={port.protocol}
              options={protocols.map((protocol) => ({ value: protocol, label: protocol }))}
              disabled={disabled}
              className="w-24"
              onChange={(protocol: PortDraft['protocol']) => updatePort(index, { protocol })}
            />
            <Input
              size="small"
              value={port.port}
              placeholder="端口号或端口名"
              disabled={disabled}
              onChange={(event) => updatePort(index, { port: event.target.value })}
            />
            <Input
              size="small"
              value={port.endPort}
              placeholder="结束端口（可选）"
              disabled={disabled}
              onChange={(event) => updatePort(index, { endPort: event.target.value })}
            />
            <Button
              size="small"
              type="text"
              danger
              icon={<X size={14} />}
              disabled={disabled}
              aria-label="移除端口"
              onClick={() => onChange({ ...rule, ports: rule.ports.filter((_item, current) => current !== index) })}
            />
          </RowGrid>
        ))}
        <Button
          size="small"
          icon={<Plus size={14} />}
          disabled={disabled}
          onClick={() => onChange({ ...rule, ports: [...rule.ports, emptyPort()] })}
        >
          添加端口
        </Button>
      </div>
    </div>
  )
}
