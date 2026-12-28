import { msg, useMessage } from '@/shell/i18n/messages'
import { Button, Checkbox, Input, Select, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import { Panel, PanelBody, KeyValueEditor } from '@/shell/components/primitives.tsx'
import { protocols } from '../domain/diagnosis'
import { emptyPeer, emptyPort, type PeerType, type PortDraft, type RuleDirection, type RuleDraft } from '../domain/policy-form'

const peerTypes: Array<{ value: PeerType; label: string }> = [
  {
    value: 'pod',
    get label() {
      return msg('同空间的 Pod')
    },
  },
  {
    value: 'namespace',
    get label() {
      return msg('指定空间的全部 Pod')
    },
  },
  {
    value: 'combined',
    get label() {
      return msg('空间与 Pod 同时匹配')
    },
  },
  {
    value: 'ipblock',
    get label() {
      return msg('IP 地址段')
    },
  },
  {
    value: 'all',
    get label() {
      return msg('不限')
    },
  },
]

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
  const msg = useMessage()

  const peerLabel = direction === 'ingress' ? msg('来源') : msg('目标')
  const updatePeer = (index: number, patch: Partial<RuleDraft['peers'][number]>) => {
    onChange({ ...rule, peers: rule.peers.map((peer, current) => (current === index ? { ...peer, ...patch } : peer)) })
  }
  const updatePort = (index: number, patch: Partial<PortDraft>) => {
    onChange({ ...rule, ports: rule.ports.map((port, current) => (current === index ? { ...port, ...patch } : port)) })
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <div className="grid min-w-0 grid-cols-1 gap-2">
        <Typography.Text strong>
          {peerLabel} {msg('· 满足任意一项')}
        </Typography.Text>
        {rule.peers.map((peer, index) => (
          <Panel key={index}>
            <PanelBody>
              <div className="flex flex-wrap items-start gap-2">
                <Select
                  size="small"
                  value={peer.type}
                  options={peerTypes}
                  disabled={disabled}
                  aria-label={msg('{{0}} {{1}} 类型', peerLabel, index + 1)}
                  className="w-44 max-w-full"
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
                <div className="grid min-w-0 flex-auto basis-64 grid-cols-1 gap-2">
                  {peer.type === 'namespace' || peer.type === 'combined' ? (
                    <>
                      <Typography.Text type={peer.namespaceLabels.length ? 'secondary' : 'warning'}>
                        {peer.namespaceLabels.length ? msg('命名空间需满足全部标签') : msg('未设置空间标签，匹配全部命名空间')}
                      </Typography.Text>
                      <KeyValueEditor
                        size="small"
                        entries={peer.namespaceLabels}
                        onChange={(namespaceLabels) => updatePeer(index, { namespaceLabels })}
                        disabled={disabled}
                        keyPlaceholder={msg('命名空间标签键')}
                        addLabel={msg('添加命名空间标签')}
                      />
                    </>
                  ) : null}
                  {peer.type === 'pod' || peer.type === 'combined' ? (
                    <>
                      <Typography.Text type="secondary">
                        {peer.podLabels.length ? msg('Pod 需满足全部标签') : msg('匹配所选命名空间中的全部 Pod')}
                      </Typography.Text>
                      <KeyValueEditor
                        size="small"
                        entries={peer.podLabels}
                        onChange={(podLabels) => updatePeer(index, { podLabels })}
                        disabled={disabled}
                        keyPlaceholder={msg('Pod 标签键')}
                        addLabel={msg('添加 Pod 标签')}
                      />
                    </>
                  ) : null}
                  {peer.type === 'ipblock' ? (
                    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
                      <label className="grid min-w-0 content-start gap-1 text-xs text-ink-sub">
                        {msg('{{0}}网段', peerLabel)}
                        <Input.TextArea
                          size="small"
                          autoSize
                          value={peer.cidr}
                          aria-label={msg('{{0}}网段 {{1}}', peerLabel, index + 1)}
                          placeholder={msg('CIDR，例如 10.0.0.0/8')}
                          disabled={disabled}
                          onChange={(event) => updatePeer(index, { cidr: event.target.value })}
                        />
                      </label>
                      <label className="grid min-w-0 content-start gap-1 text-xs text-ink-sub">
                        {msg('排除网段（可选）')}
                        <Input.TextArea
                          size="small"
                          autoSize
                          value={peer.except}
                          aria-label={msg('{{0}}排除网段 {{1}}', peerLabel, index + 1)}
                          placeholder={msg('多个网段用逗号分隔')}
                          disabled={disabled}
                          onChange={(event) => updatePeer(index, { except: event.target.value })}
                        />
                      </label>
                    </div>
                  ) : null}
                  {peer.type === 'all' ? (
                    <Typography.Text type="warning">{msg('不限制{{0}}，包括集群外的 IP 地址', peerLabel)}</Typography.Text>
                  ) : null}
                </div>
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<X size={14} />}
                  disabled={disabled}
                  aria-label={msg('移除{{0}}', peerLabel)}
                  onClick={() => onChange({ ...rule, peers: rule.peers.filter((_item, current) => current !== index) })}
                />
              </div>
            </PanelBody>
          </Panel>
        ))}
        <Button
          size="small"
          icon={<Plus size={14} />}
          disabled={disabled || rule.peers.some((peer) => peer.type === 'all')}
          onClick={() => onChange({ ...rule, peers: [...rule.peers, emptyPeer()] })}
        >
          {msg('添加{{0}}', peerLabel)}
        </Button>
      </div>

      <div className="grid gap-2">
        <Typography.Text strong>
          {msg('目标端口 ·')} {rule.ports.length ? msg('满足任意一项') : msg('未限制协议和端口')}
        </Typography.Text>
        {rule.ports.length ? (
          <Typography.Text type="secondary">
            {msg('端口与{{0}}必须同时符合本规则。连续范围请填写起始和结束端口，端口名仅适用于单个端口。', peerLabel)}
          </Typography.Text>
        ) : null}
        {rule.ports.map((port, index) => (
          <div key={index} className="flex min-w-0 flex-wrap items-center gap-2">
            <Select
              size="small"
              value={port.protocol}
              aria-label={msg('协议 {{0}}', index + 1)}
              options={protocols.map((protocol) => ({ value: protocol, label: protocol }))}
              disabled={disabled}
              className="w-24"
              onChange={(protocol: PortDraft['protocol']) => updatePort(index, { protocol })}
            />
            <Checkbox
              checked={Boolean(port.allPorts)}
              disabled={disabled}
              onChange={(event) => updatePort(index, { allPorts: event.target.checked })}
            >
              {msg('该协议全部端口')}
            </Checkbox>
            {!port.allPorts ? (
              <div className="grid min-w-0 flex-auto basis-80 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
                <label className="grid min-w-0 gap-1 text-xs text-ink-sub">
                  {msg('起始端口或端口名')}
                  <Input
                    size="small"
                    value={port.port}
                    aria-label={msg('起始端口或端口名') + ' ' + (index + 1)}
                    placeholder={msg('端口号或端口名')}
                    disabled={disabled}
                    onChange={(event) => updatePort(index, { port: event.target.value })}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-ink-sub">
                  {msg('结束端口（可选）')}
                  <Input
                    size="small"
                    value={port.endPort}
                    aria-label={msg('结束端口') + ' ' + (index + 1)}
                    placeholder={msg('结束端口（可选）')}
                    disabled={disabled}
                    onChange={(event) => updatePort(index, { endPort: event.target.value })}
                  />
                </label>
              </div>
            ) : null}
            <Button
              size="small"
              type="text"
              danger
              icon={<X size={14} />}
              disabled={disabled}
              aria-label={msg('移除端口')}
              onClick={() => onChange({ ...rule, ports: rule.ports.filter((_item, current) => current !== index) })}
            />
          </div>
        ))}
        <Button
          size="small"
          icon={<Plus size={14} />}
          disabled={disabled}
          onClick={() => onChange({ ...rule, ports: [...rule.ports, emptyPort()] })}
        >
          {msg('添加端口')}
        </Button>
      </div>
    </div>
  )
}
