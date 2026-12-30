import { useState } from 'react'
import { useMutation, useQuery, useQueries } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Table, Tabs, Tag, Timeline, Typography } from 'antd'
import { Check, Search } from 'lucide-react'
import { helmApi, type Change, type ChangeItem, type Command, type Decision } from '@/api/helm'
import { EmptyState, StatusBadge } from '@/shell/components/feedback'
import { PageHeader } from '@/shell/components/PageHeader'
import { Panel, PanelBody, CodeBlock } from '@/shell/components/primitives'
import { useCompactLayout } from '@/shell/use-media-query'
import { useMessage } from '@/shell/i18n/messages'
import { Back, crumbs, Pending, Phase, Problem, Progress, Refresh, SourceSummary, useRefresh, type Workspace } from './common'
import { actionLabel, phaseLabel, when, yaml, short } from './model'

interface Props {
  workspace: Workspace
}
export function ChangeList({ workspace: w, filter = '' }: Props & { filter?: string }) {
  const msg = useMessage()
  const [query, setQuery] = useState(filter)
  const [status, setStatus] = useState('')
  const compact = useCompactLayout(570)
  const spaces = w.scopes.filter((scope) => w.permissions[scope.namespace])
  const items = useQueries({
    queries: spaces.map((scope) => ({
      queryKey: ['helm', 'changes', scope],
      queryFn: ({ signal }: { signal: AbortSignal }) => helmApi.changes(scope, signal),
      retry: false as const,
      staleTime: 0,
      gcTime: 0,
    })),
  })
  const all = items.flatMap((q) => q.data?.items || []).sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  const rows = all.filter(
    (c) =>
      (!status || status === c.status) &&
      [c.name, c.namespace, c.id, c.requester, c.source?.repo, c.source?.commit].some((s) =>
        s?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const view = (c: Change) => w.navigate({ kind: 'change', namespace: c.namespace, id: c.id })
  return (
    <>
      <PageHeader
        title={msg('变更记录')}
        breadcrumbs={crumbs()}
        actions={
          <>
            <Refresh />
            <Button
              onClick={() => {
                setStatus('pending')
                setQuery('')
              }}
            >
              {msg('待审批')} {all.filter((x) => x.status === 'pending').length}
            </Button>
          </>
        }
      />
      {items.map((q, i) => q.error && <Problem key={i} error={q.error} retry={q.refetch} />)}
      <Panel>
        <div className="helm-bar">
          <Input
            allowClear
            aria-label={msg('搜索变更')}
            placeholder={msg('搜索实例、编号、申请人或 SHA')}
            style={{ width: 320, maxWidth: '100%' }}
            prefix={<Search size={14} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            style={{ minWidth: 130 }}
            value={status}
            onChange={setStatus}
            options={[
              { label: msg('全部状态'), value: '' },
              ...[...new Set(all.map((x) => x.status))].map((value) => ({ label: phaseLabel(value), value })),
            ]}
          />
        </div>
        <Table
          rowKey={(x) => x.namespace + '/' + x.id}
          dataSource={rows}
          loading={items.some((x) => x.isPending)}
          size="small"
          pagination={{ hideOnSinglePage: true }}
          columns={[
            {
              title: msg('实例 / 空间'),
              render: (_, c) => (
                <>
                  <Button type="link" size="small" onClick={() => view(c)}>
                    {c.name}
                  </Button>
                  <div className="text-ink-weak text-xs">
                    {c.namespace} · {c.id}
                  </div>
                </>
              ),
            },
            {
              title: msg('操作'),
              hidden: compact,
              render: (_, c) => (
                <>
                  {actionLabel(c.action)} <code>{short(c.source?.commit)}</code>
                </>
              ),
            },
            { title: msg('状态'), render: (_, c) => <Phase change={c} /> },
            { title: msg('申请人'), hidden: compact, dataIndex: 'requester' },
            { title: msg('更新时间'), responsive: ['xl'], render: (_, c) => when(c.updated) },
            {
              title: msg('操作'),
              align: 'right',
              render: (_, c) => (
                <Button type="link" size="small" onClick={() => view(c)}>
                  {msg('详情')}
                </Button>
              ),
            },
          ]}
        />
      </Panel>
    </>
  )
}

function Impact({ item: c }: { item: Change }) {
  const msg = useMessage()
  const plan = c.plan
  if (!plan) return null
  const modes = { add: msg('新增'), modify: msg('修改'), delete: msg('删除'), keep: msg('保留'), unchanged: msg('不变') }
  const table = (entries: ChangeItem[] = []) => (
    <Table
      rowKey={(x) => [x.apiVersion, x.kind, x.namespace, x.name, x.events?.join(',')].join('/')}
      size="small"
      pagination={false}
      dataSource={entries || []}
      columns={[
        { title: msg('资源类型'), dataIndex: 'kind' },
        {
          title: msg('名称'),
          render: (_, x) => (
            <>
              {x.name}
              {x.events?.length ? (
                <div className="text-xs text-ink-weak">
                  {x.events.join(', ')} · {x.deletePolicies?.join(', ')}
                </div>
              ) : null}
            </>
          ),
        },
        {
          title: msg('操作'),
          render: (_, r) => (
            <StatusBadge
              tone={r.action === 'delete' ? 'danger' : r.action === 'add' ? 'success' : r.action === 'modify' ? 'info' : 'neutral'}
            >
              {modes[r.action] || r.action}
            </StatusBadge>
          ),
        },
      ]}
    />
  )
  const old = plan.before,
    newer = plan.after
  const keys = [...new Set([...Object.keys(old || {}), ...Object.keys(newer || {})])].filter(
    (key) => JSON.stringify(old?.[key]) !== JSON.stringify(newer?.[key]),
  )
  return (
    <>
      <Panel>
        <div className="helm-bar">
          <strong>{msg('影响范围')}</strong>
          <Tag>
            {msg('修订')} r{c.revision || 0} → {c.action === 'uninstall' ? msg('卸载') : 'r' + (c.revision + 1)}
          </Tag>
          {plan.version && <Tag>Chart {plan.version}</Tag>}
          <span>{c.approval ? msg('独立审批后执行') : msg('确认后执行')}</span>
        </div>
        <PanelBody>
          <Tabs
            items={[
              { key: 'objects', label: msg('资源差异'), children: table(plan.changes) },
              {
                key: 'values',
                label: msg('Values 差异'),
                children: keys.length ? (
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-4">
                    {[old, newer].map((x, i) => (
                      <div key={i}>
                        <strong>{i ? msg('变更后') : msg('变更前')}</strong>
                        <CodeBlock>{yaml(Object.fromEntries(keys.map((key) => [key, x?.[key]])))}</CodeBlock>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState text={msg('无可显示的配置差异')} />
                ),
              },
              {
                key: 'hooks',
                label: msg('Hook 与保留项'),
                children: table([...(plan.hooks || []), ...(plan.changes || []).filter((x) => x.action === 'keep')]),
              },
            ]}
          />
        </PanelBody>
      </Panel>
      <Typography.Text className="break-all font-mono text-xs" copyable={{ text: plan.digest }}>
        {msg('预览摘要')} {plan.digest}
      </Typography.Text>
    </>
  )
}

interface ReviewProps extends Props {
  item: Change
  onBack: () => void
  onResult: (change: Change) => void
}
export function Review({ item, workspace: w, onBack, onResult }: ReviewProps) {
  const msg = useMessage()
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState('')
  const remove = item.action === 'uninstall'
  const scope = w.scopes.find((x) => x.namespace === item.namespace)!
  const refresh = useRefresh()
  const submit = useMutation({
    mutationFn: () => helmApi.decide(scope, item.id, 'submit', { digest: item.plan?.digest, note, confirm }),
    onSuccess: (result) => {
      void refresh()
      onResult(result)
    },
  })
  return (
    <>
      <PageHeader
        title={msg('{{0}}预览', actionLabel(item.action))}
        breadcrumbs={crumbs()}
        description={[item.cluster, item.namespace, item.name].join(' / ')}
        actions={<Back onClick={onBack} text={msg('返回配置')} />}
      />
      {!remove && item.action !== 'rollback' && <Progress current={2} />}
      <SourceSummary source={item.source} previous={item.previousSource} />
      <Alert
        type={remove ? 'warning' : 'success'}
        showIcon
        title={remove ? msg('卸载会移除列出的资源，请核对保留项。') : msg('服务端预览已完成，执行前将重新校验权限与修订。')}
      />
      <Impact item={item} />
      <Input
        aria-label={msg('变更说明')}
        disabled={submit.isPending}
        value={note}
        maxLength={256}
        placeholder={msg('变更说明（选填）')}
        onChange={(e) => setNote(e.target.value)}
      />
      {remove && (
        <label>
          {msg('请输入实例名称 {{0}} 确认卸载', item.name)}
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
      )}
      {submit.error ? (
        <Alert
          showIcon
          type="warning"
          title={msg('请先查询变更记录核对结果，避免重复执行。')}
          description={item.id + ' · ' + submit.error.message}
          action={<Button onClick={() => onResult(item)}>{msg('查看记录')}</Button>}
        />
      ) : null}
      <div className="flex justify-end">
        <Button
          data-testid="helm-submit"
          icon={<Check size={14} />}
          type="primary"
          danger={remove}
          disabled={!item.plan?.digest || (remove && confirm !== item.name) || !!submit.error}
          loading={submit.isPending}
          onClick={() => submit.mutate()}
        >
          {item.approval ? msg('提交审批') : msg('确认{{0}}', actionLabel(item.action))}
        </Button>
      </div>
    </>
  )
}

export function ChangeDetail({ workspace: w, id, namespace }: Props & { id: string; namespace: string }) {
  const msg = useMessage()
  const [choice, setChoice] = useState<'approve' | 'reject'>()
  const [comment, setComment] = useState('')
  const scope = w.scopes.find((x) => x.namespace === namespace)!
  const query = useQuery({
    queryKey: ['helm', 'change', scope, id],
    queryFn: ({ signal }) => helmApi.change(scope, id, signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.status === 'executing' ? 3000 : false),
  })
  const refresh = useRefresh()
  const decide = useMutation({
    mutationFn: ({ action, body }: { action: Command; body: Decision }) => helmApi.decide(scope, id, action, body),
    onSuccess: () => {
      setChoice(undefined)
      void refresh()
    },
  })
  const back = <Back text={msg('变更记录')} onClick={() => w.navigate({ kind: 'changes' })} />
  const c = query.data
  if (!c || query.error)
    return (
      <>
        {back}
        <Pending query={query} />
      </>
    )
  const rights = w.permissions[namespace]
  const release = w.releases.find((r) => r.namespace === namespace && r.name === c.name)
  const approval = rights?.approve && w.user !== c.requester && c.status === 'pending'
  const execute = rights?.write && c.status === 'approved'
  return (
    <>
      <PageHeader
        title={actionLabel(c.action) + ' · ' + c.name}
        description={c.id + ' · ' + c.cluster + ' / ' + namespace}
        breadcrumbs={crumbs()}
        actions={
          <>
            {back}
            <Refresh busy={query.isFetching} />
            {release && <Button onClick={() => w.navigate({ kind: 'release', release })}>{msg('查看实例')}</Button>}
            {approval && (
              <>
                <Button danger onClick={() => setChoice('reject')}>
                  {msg('拒绝')}
                </Button>
                <Button type="primary" onClick={() => setChoice('approve')}>
                  {msg('批准')}
                </Button>
              </>
            )}
            {execute && (
              <Button
                type="primary"
                loading={decide.isPending}
                disabled={!!decide.error}
                onClick={() => decide.mutate({ action: 'execute', body: {} })}
              >
                {msg('确认执行')}
              </Button>
            )}
          </>
        }
      />
      {c.action !== 'adopt' && c.action !== 'detach' && <Progress current={3} />}
      <div className="helm-row">
        <Phase change={c} />
        <span>
          {msg('申请人')} {c.requester}
        </span>
        {c.note && <span>{c.note}</span>}
      </div>
      {c.message && <Alert showIcon title={c.message} type={c.status === 'failed' ? 'error' : 'info'} />}
      {c.status === 'pending' && c.requester === w.user && <Alert type="info" title={msg('申请人不能自审，请等待其他审批人处理。')} />}
      {decide.error && (
        <Alert
          type="warning"
          title={msg('请先查询变更记录核对结果，避免重复执行。')}
          description={decide.error.message}
          action={
            <Button
              onClick={() => {
                void query.refetch().then((q) => {
                  if (!q.error) decide.reset()
                })
              }}
            >
              {msg('刷新')}
            </Button>
          }
        />
      )}
      <SourceSummary source={c.source} previous={c.previousSource} />
      {rights?.values && <Impact item={c} />}
      <Panel>
        <PanelBody>
          <Timeline
            items={[
              { content: when(c.created) + ' · ' + c.requester },
              ...(c.reviewer ? [{ content: c.reviewer + ' · ' + (c.comment || '—') }] : []),
              { content: [when(c.updated), c.executor, phaseLabel(c.status)].filter(Boolean).join(' · ') },
            ]}
          />
        </PanelBody>
      </Panel>
      <Modal
        open={!!choice && !!approval}
        title={choice === 'approve' ? msg('批准变更') : msg('拒绝变更')}
        okText={choice === 'approve' ? msg('确认批准') : msg('确认拒绝')}
        okButtonProps={{ disabled: choice === 'reject' && !comment.trim(), danger: choice === 'reject' }}
        confirmLoading={decide.isPending}
        onCancel={() => setChoice(undefined)}
        onOk={() => choice && decide.mutate({ action: choice, body: { comment } })}
      >
        <p>
          {c.name} · {c.id}
        </p>
        <Input.TextArea
          aria-label={msg('审批意见')}
          placeholder={msg('审批意见')}
          maxLength={256}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <Problem error={decide.error} />
      </Modal>
    </>
  )
}
