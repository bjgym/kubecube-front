import { useMessage } from '@/shell/i18n/messages'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Drawer, Input, Modal, Space, Table, Tabs, Tag, Typography, message } from 'antd'
import { replicaDescription } from '@/domain/agent-session-unified'
import type { AgentApi } from '@/api/agent'
import type { SandboxEdit } from '@/types/agent'
import type { AgentSessionUnified, SandboxResource } from '@/types/agent-session-unified'
import { userFacingError } from '../../shared'

export function FormalDiff({ changes }: { changes: SandboxEdit[] }) {
  const msg = useMessage()
  return (
    <div className="grid gap-3">
      {changes.map((change) => (
        <div key={change.key}>
          <Typography.Text strong>{change.key}</Typography.Text>{' '}
          <Tag>{change.target.operation === 'create' ? msg('创建') : msg('修改')}</Tag>
          <div className="text-xs text-ink-weak">
            {change.target.cluster} / {change.target.namespace} {change.target.resourceVersion && ' · ' + change.target.resourceVersion}
          </div>
          <Table
            size="small"
            pagination={false}
            rowKey="path"
            dataSource={change.fields}
            columns={[
              { title: msg('字段'), dataIndex: 'path', render: (value) => <span className="break-all">{value}</span> },
              ...(['before', 'after'] as const).map((key) => ({
                title: key === 'before' ? msg('原环境（复刻时）') : msg('拟发布配置'),
                dataIndex: key,
                render: (value: unknown) => <pre className="whitespace-pre-wrap break-all">{JSON.stringify(value, null, 2) ?? '—'}</pre>,
              })),
            ]}
          />
        </div>
      ))}
    </div>
  )
}

export function SandboxDrawer({
  api,
  session,
  cluster,
  onClose,
  onRecords,
}: {
  api: AgentApi
  session: AgentSessionUnified
  cluster?: string
  onClose: () => void
  onRecords: () => void
}) {
  const msg = useMessage()
  const ns = session.metadata.namespace || ''
  const name = session.metadata.name
  const [keys, setKeys] = useState<string[]>([])
  const [editor, setEditor] = useState<string>()
  const [summary, setSummary] = useState('')
  const [command, setCommand] = useState('')
  const [invalidated, setInvalidated] = useState<string>()
  const [requestId, setRequestId] = useState('')
  const query = useQuery({
    queryKey: ['agent', 'sandbox', cluster, ns, name, session.metadata.uid],
    queryFn: () => api.sandboxWorkspace(ns, name, cluster),
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  })
  const data = query.data
  const workspace = data?.workspace
  const changes = workspace?.changes || []
  const selected = changes.filter((c) => keys.includes(c.key))
  const proof = data?.validation
  const verified =
    proof &&
    invalidated !== proof.digest &&
    keys.length > 0 &&
    keys.length === proof.keys.length &&
    keys.every((k) => proof.keys.includes(k))
  const mutation = useMutation({
    mutationFn: ({ action, body }: { action: Parameters<AgentApi['sandboxAction']>[3]; body: Record<string, unknown> }) =>
      api.sandboxAction(ns, name, cluster, action, body),
    onSuccess: async (result, { action }) => {
      if (action === 'apply') setEditor(undefined)
      if (action === 'validate') setInvalidated(undefined)
      if (action === 'propose') {
        setRequestId(result.requestId || '')
        void message.success(msg('已提交变更单 {{0}}', result.requestId || ''))
      }
      await query.refetch()
    },
    onError: () => void query.refetch(),
  })
  const busy = mutation.isPending || query.isError
  const run = (action: Parameters<AgentApi['sandboxAction']>[3], body: Record<string, unknown> = {}) => mutation.mutate({ action, body })
  const edit = (obj: SandboxResource) => {
    const { status: _, metadata, ...rest } = obj
    setEditor(
      JSON.stringify(
        {
          ...rest,
          metadata: {
            name: metadata.name,
            namespace: metadata.namespace,
            resourceVersion: metadata.resourceVersion,
            ...('labels' in metadata ? { labels: metadata.labels } : {}),
          },
        },
        null,
        2,
      ),
    )
  }
  return (
    <Drawer
      open
      onClose={onClose}
      size="large"
      title={msg('沙箱 · {{0}}', name)}
      extra={<Button onClick={onRecords}>{msg('操作记录')}</Button>}
      data-test="sandbox-drawer"
    >
      <div className="grid gap-3">
        <Descriptions
          size="small"
          column={2}
          items={[
            { key: 'group', label: msg('原环境'), children: session.spec.groupRef?.name || session.spec.scope?.ref.name },
            { key: 'ns', label: msg('沙箱'), children: session.status?.sandboxNamespace },
            { key: 'count', label: msg('已复刻'), children: data ? msg('{{0}} 项', data.replicas.length) : '—' },
            { key: 'access', label: msg('沙箱外只读'), children: msg('{{0}} 项', session.spec.selection?.resources?.length || 0) },
          ]}
        />
        {query.error && (
          <Alert
            type="error"
            title={userFacingError(query.error)}
            action={<Button onClick={() => void query.refetch()}>{msg('重试')}</Button>}
          />
        )}
        {mutation.error && <Alert type="error" title={userFacingError(mutation.error)} />}
        {data && (
          <details>
            <summary className="cursor-pointer">{msg('查看复刻清单')}</summary>
            <Table
              size="small"
              rowKey={(r) => r.source.uid}
              pagination={false}
              dataSource={data.replicas}
              columns={[
                { title: msg('原资源'), render: (_, r) => r.source.kind + '/' + r.source.name },
                { title: msg('原版本'), dataIndex: 'version' },
                { title: msg('隔离处理'), render: (_, r) => replicaDescription(r) },
              ]}
            />
          </details>
        )}
        <Space wrap>
          <Button disabled={busy || !data} onClick={() => run(data?.manual ? 'release' : 'takeover')}>
            {data?.manual ? msg('交还 AI') : msg('手动接管')}
          </Button>
          {data?.manual && <Tag color={toneTagColor('warning')}>{msg('AI 修改已暂停')}</Tag>}
          <Button loading={query.isFetching} onClick={() => void query.refetch()}>
            {msg('刷新')}
          </Button>
        </Space>
        <Tabs
          items={[
            {
              key: 'resources',
              label: msg('沙箱资源（{{0}}）', workspace?.resources?.length || 0),
              children: (
                <div className="grid gap-3">
                  {data?.manual && <Button onClick={() => setEditor('')}>{msg('新建资源')}</Button>}
                  <Table<SandboxResource>
                    loading={query.isLoading}
                    size="small"
                    rowKey={(r) => r.metadata.uid}
                    dataSource={workspace?.resources || []}
                    expandable={{ expandedRowRender: (r) => <pre className="max-h-80 overflow-auto">{JSON.stringify(r, null, 2)}</pre> }}
                    columns={[
                      { title: msg('资源名称 / 类型'), render: (_, r) => r.kind + '/' + r.metadata.name },
                      {
                        title: msg('变更差异'),
                        render: (_, r) => (changes.some((c) => c.key === r.kind + '/' + r.metadata.name) ? msg('有变更') : '—'),
                      },
                      {
                        title: msg('操作'),
                        render: (_, r) =>
                          data?.manual ? (
                            <Space>
                              <Button type="link" size="small" disabled={busy} onClick={() => edit(r)}>
                                {msg('编辑')}
                              </Button>
                              <Button
                                danger
                                type="link"
                                size="small"
                                disabled={busy}
                                onClick={() =>
                                  Modal.confirm({
                                    title: msg('删除沙箱副本 {{0}}？', r.metadata.name),
                                    content: msg('仅删除沙箱资源，不会删除原环境资源。'),
                                    onOk: () => run('apply', { remove: r.kind + '/' + r.metadata.name, uid: r.metadata.uid }),
                                  })
                                }
                              >
                                {msg('删除')}
                              </Button>
                            </Space>
                          ) : (
                            msg('展开查看')
                          ),
                      },
                    ]}
                  />
                  <details>
                    <summary className="cursor-pointer">{msg('沙箱操作记录')}</summary>
                    {data?.history?.map((h) => (
                      <p key={h.name}>
                        {h.time} · {h.name} · {h.phase} {h.results}
                      </p>
                    ))}
                  </details>
                </div>
              ),
            },
            {
              key: 'diff',
              label: msg('变更差异（{{0}}）', changes.length),
              children: (
                <div className="grid gap-3">
                  <Alert
                    type="info"
                    title={msg(
                      '按资源选择变更。若只需部分字段，请先在沙箱中恢复其余修改，再运行冒烟测试并验证。沙箱删除、自动缩容和隔离配置不会发布。',
                    )}
                  />
                  <Table
                    size="small"
                    rowKey="key"
                    dataSource={changes}
                    pagination={false}
                    rowSelection={{
                      selectedRowKeys: keys,
                      onChange: (ids) => {
                        if (verified) setInvalidated(proof.digest)
                        setKeys(ids.map(String))
                        setRequestId('')
                      },
                    }}
                    columns={[
                      { title: msg('资源'), dataIndex: 'key' },
                      { title: msg('变更'), render: (_, r) => (r.target.operation === 'create' ? msg('新增，需明确选中') : msg('修改')) },
                    ]}
                  />
                  <FormalDiff changes={selected} />
                  {data?.smokeTests?.slice(-1).map((s) => (
                    <div key={s.name}>
                      {msg('最近冒烟任务')} · {s.jobName} · {s.phase}
                    </div>
                  ))}
                  {verified ? (
                    <Alert type="success" title={msg('所选内容已验证')} description={proof.job + ' · ' + proof.validatedAt} />
                  ) : (
                    keys.length > 0 && <Alert type="warning" title={msg('所选内容需要复验')} />
                  )}
                  {data?.manual && (
                    <>
                      <Input.TextArea
                        placeholder={msg('冒烟命令参数，按行填写，每行一个参数')}
                        value={command}
                        onChange={(e) => setCommand(e.target.value)}
                      />
                      <Space>
                        <Button
                          disabled={busy || !keys.length || !command.trim()}
                          onClick={() =>
                            run('smoke', {
                              selection: keys,
                              command: command.trim().split('\n'),
                              idempotencyKey: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
                            })
                          }
                        >
                          {msg('运行冒烟测试')}
                        </Button>
                        <Button disabled={busy || !keys.length} onClick={() => run('validate', { selection: keys })}>
                          {msg('验证所选变更')}
                        </Button>
                      </Space>
                      <Input placeholder={msg('变更摘要')} value={summary} onChange={(e) => setSummary(e.target.value)} />
                      <Button
                        type="primary"
                        disabled={busy || !verified || !summary.trim() || !!requestId}
                        onClick={() => run('propose', { changeSet: proof?.digest, summary: summary.trim(), idempotencyKey: proof?.digest })}
                      >
                        {msg('提交变更单')}
                      </Button>
                    </>
                  )}
                  {requestId && <Alert type="success" title={msg('已提交变更单 {{0}}', requestId)} />}
                </div>
              ),
            },
          ]}
        />
      </div>
      <Modal
        open={editor !== undefined}
        title={msg('编辑沙箱资源')}
        onCancel={() => setEditor(undefined)}
        okText={msg('应用到沙箱')}
        confirmLoading={mutation.isPending}
        okButtonProps={{ disabled: !data?.manual || !editor?.trim() || query.isError }}
        onOk={() => run('apply', { manifests: [editor] })}
      >
        <Input.TextArea value={editor} rows={18} onChange={(e) => setEditor(e.target.value)} />
        {mutation.error && <Alert type="error" title={userFacingError(mutation.error)} />}
      </Modal>
    </Drawer>
  )
}
