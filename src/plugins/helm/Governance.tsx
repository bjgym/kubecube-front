import { useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag } from 'antd'
import { FileArchive, GitBranch, Plus, Search } from 'lucide-react'
import { helmApi, type Repository, type SourceType, type RepoInput } from '@/api/helm'
import { PageHeader } from '@/shell/components/PageHeader'
import { Panel, PanelToolbar } from '@/shell/components/primitives'
import { StatusBadge } from '@/shell/components/feedback'
import { useMessage } from '@/shell/i18n/messages'
import { useScopeState } from '@/shell/scope-service'
import { useAuthState } from '@/shell/auth-service'
import { confirmLeave } from '@/shell/confirm'
import { useCompactLayout } from '@/shell/use-media-query'
import { crumbs, Problem, Refresh, useDirty, useRefresh } from './common'
import { openView } from './routes'
import { when } from './model'

interface Props {
  ctx: Context
}
const fresh = { retry: false, staleTime: 0, gcTime: 0 }
const kinds: SourceType[] = ['https', 'oci', 'git', 'offline']
function newSource(type: SourceType, project = ''): Repository {
  return { type, name: '', enabled: true, projects: project ? [project] : [], url: '' }
}
export function Governance({ ctx }: Props) {
  const msg = useMessage()
  const { project } = useScopeState()
  const auth = useAuthState()
  const quick = new URLSearchParams(ctx.router.search).get('connect') === 'git'
  const [selected, select] = useState<Repository | undefined>(quick ? newSource('git', project) : undefined)
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const compact = useCompactLayout(650)
  const list = useQuery({
    ...fresh,
    queryKey: ['helm', 'repositories'],
    queryFn: ({ signal }) => helmApi.sources(signal),
    enabled: auth.identities.platformAdmin,
  })
  const refresh = useRefresh()
  const command = useMutation({
    mutationFn: ({ r, action }: { r: Repository; action: 'remove' | 'sync' | 'toggle' }) => {
      if (action === 'toggle') return helmApi.save({ ...r, enabled: !r.enabled })
      return helmApi[action](r.name)
    },
    onSuccess: async () => {
      await refresh()
    },
  })
  if (!auth.identities.platformAdmin) return <Alert type="warning" showIcon title={msg('仅平台管理员可管理仓库和授权')} />
  const label = (x: SourceType) => (x === 'offline' ? msg('离线包') : x === 'git' ? 'Git' : x.toUpperCase())
  const items = list.error ? [] : list.data?.items || []
  const repos = items.filter(
    (r) =>
      (!type || r.type === type) && [r.name, r.url, ...(r.projects || [])].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const pending = command.isPending || list.isFetching
  return (
    <section className="helm-root">
      <PageHeader
        title={msg('Chart 仓库')}
        breadcrumbs={crumbs()}
        actions={
          <>
            <Refresh busy={list.isFetching} />
            <>
              <Button icon={<FileArchive size={14} />} onClick={() => select(newSource('offline'))}>
                {msg('导入离线包')}
              </Button>
              <Button icon={<GitBranch size={14} />} onClick={() => select(newSource('git'))}>
                {msg('接入 Git 仓库')}
              </Button>
              <Button type="primary" icon={<Plus size={14} />} onClick={() => select(newSource('https'))}>
                {msg('新增仓库')}
              </Button>
            </>
          </>
        }
      />
      {command.isSuccess && <Alert showIcon type="success" title={msg('仓库已更新')} />}
      <Problem error={command.error} />
      <Problem error={list.error} retry={list.refetch} />
      <Panel>
        <PanelToolbar
          start={
            <>
              <Input
                aria-label={msg('搜索仓库')}
                allowClear
                placeholder={msg('搜索仓库、地址或项目')}
                prefix={<Search size={14} />}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ width: 265, maxWidth: '100%' }}
              />
              <Select
                aria-label={msg('仓库类型')}
                value={type}
                style={{ minWidth: 120 }}
                onChange={setType}
                options={[{ value: '', label: msg('全部类型') }, ...kinds.map((value) => ({ value, label: label(value) }))]}
              />
            </>
          }
        />
        <Table
          size="small"
          dataSource={repos}
          loading={list.isPending}
          rowKey="name"
          pagination={{ hideOnSinglePage: true }}
          columns={[
            {
              title: msg('仓库名称'),
              render: (_, r) => (
                <>
                  <Button type="link" size="small" onClick={() => select(r)}>
                    {r.name}
                  </Button>
                  <div className="text-xs text-ink-weak">
                    {label(r.type)} · {r.url || r.digest}
                  </div>
                </>
              ),
            },
            {
              title: msg('状态'),
              render: (_, r) => (
                <StatusBadge tone={!r.enabled ? 'neutral' : r.synced ? 'success' : 'warning'}>
                  {!r.enabled ? msg('已停用') : r.synced ? msg('已同步') : msg('未同步')}
                </StatusBadge>
              ),
            },
            {
              title: msg('授权项目'),
              hidden: compact,
              render: (_, r) => (r.projects?.length ? r.projects.map((p) => <Tag key={p}>{p}</Tag>) : msg('暂未授权')),
            },
            { title: msg('更新时间'), responsive: ['xl'], render: (_, r) => when(r.updated || '') },
            {
              title: msg('操作'),
              align: 'right',
              render: (_, r) => (
                <Space size="small" wrap>
                  <Button size="small" type="link" onClick={() => select(r)}>
                    {msg('编辑')}
                  </Button>
                  <>
                    {r.enabled && r.synced && r.projects?.includes(project) && (
                      <Button
                        size="small"
                        type="link"
                        onClick={() =>
                          openView(ctx, 'charts', { repo: r.name, channel: r.type === 'git' || r.type === 'offline' ? r.type : 'chart' })
                        }
                      >
                        {msg('浏览')}
                      </Button>
                    )}
                    <Button size="small" type="link" disabled={pending} onClick={() => command.mutate({ r, action: 'sync' })}>
                      {msg('同步')}
                    </Button>
                    <Popconfirm
                      title={r.enabled ? msg('确认停用仓库 {{0}}？', r.name) : msg('确认启用仓库 {{0}}？', r.name)}
                      onConfirm={() => command.mutate({ r, action: 'toggle' })}
                    >
                      <Button size="small" type="link" disabled={pending}>
                        {r.enabled ? msg('停用') : msg('启用')}
                      </Button>
                    </Popconfirm>
                    {!r.enabled && !r.projects?.length && (
                      <Popconfirm title={msg('确认删除仓库 {{0}}？', r.name)} onConfirm={() => command.mutate({ r, action: 'remove' })}>
                        <Button size="small" type="link" danger disabled={pending}>
                          {msg('删除')}
                        </Button>
                      </Popconfirm>
                    )}
                  </>
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      {selected && <Connection item={selected} ctx={ctx} names={items.map((x) => x.name)} close={() => select(undefined)} />}
    </section>
  )
}

function address(value: string, type: SourceType) {
  try {
    const url = new URL(value)
    return (
      !!url.hostname && url.protocol === (type === 'oci' ? 'oci:' : 'https:') && !url.username && !url.password && !url.search && !url.hash
    )
  } catch {
    return false
  }
}
function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
function Connection({ ctx, item, close, names }: { ctx: Context; item: Repository; names: string[]; close: () => void }) {
  const msg = useMessage()
  const { tenant, project, projects } = useScopeState()
  const edit = !!item.name
  const [source, setSource] = useState<RepoInput>(item)
  const [file, setFile] = useState<File>()
  const offline = source.type === 'offline'
  const git = source.type === 'git'
  const refresh = useRefresh()
  const library = useQuery({
    ...fresh,
    queryKey: ['helm', 'library', tenant, project],
    enabled: git && !edit && ctx.features.agentenv && !!project,
    queryFn: ({ signal }) => helmApi.projectRepositories(tenant, project, signal),
  })
  const payload = async (): Promise<RepoInput> => {
    if (offline && file) return { ...source, data: await readFile(file) }
    return source
  }
  const test = useMutation({ mutationFn: async () => helmApi.test(await payload()) })
  const save = useMutation({
    mutationFn: async () => helmApi.save(await payload()),
    onSuccess: () => {
      close()
      void refresh()
    },
  })
  const changed = source !== item || !!file
  useDirty(ctx, changed)
  const update = (next: Partial<RepoInput>) => {
    setSource({ ...source, ...next })
    test.reset()
    save.reset()
  }
  const duplicate = !edit && names.includes(source.name)
  const validName = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(source.name) && source.name.length <= 63 && !duplicate
  const validFile = !!file && /\.tgz$/i.test(file.name) && file.size > 0 && file.size <= 950 * 1024
  const validDigest = !source.digest || /^sha256:[a-f0-9]{64}$/.test(source.digest)
  const valid = validName && (offline ? edit || (validFile && validDigest) : address(source.url, source.type))
  const needTest = !edit || source.credential !== item.credential
  const busy = test.isPending || save.isPending
  const title = edit ? msg('编辑仓库') : offline ? msg('导入离线包') : git ? msg('接入 Git 仓库') : msg('新增仓库')
  const options = projects.map((p) => ({ label: p.metadata.name, value: p.metadata.name }))
  return (
    <Modal
      open
      title={title}
      width={620}
      mask={{ closable: false }}
      onCancel={async () => {
        if (!busy && (!changed || (await confirmLeave()))) close()
      }}
      footer={
        <Space wrap>
          <Button onClick={() => test.mutate()} loading={test.isPending} disabled={!valid || busy}>
            {offline ? msg('校验离线包') : msg('测试连接')}
          </Button>
          <Button
            type="primary"
            loading={save.isPending}
            disabled={!changed || !valid || busy || (needTest && !test.isSuccess)}
            onClick={() => save.mutate()}
          >
            {needTest ? msg('保存并同步') : msg('保存')}
          </Button>
        </Space>
      }
    >
      <Form layout="vertical" disabled={busy}>
        {!edit && (
          <Form.Item label={msg('仓库类型')}>
            <Segmented
              block
              options={kinds.map((value) => ({
                value,
                label: value === 'offline' ? msg('离线包') : value === 'git' ? 'Git' : value.toUpperCase(),
              }))}
              value={source.type}
              onChange={(type) => {
                setFile(undefined)
                update({ type: type as SourceType, url: '', digest: undefined, credential: undefined })
              }}
            />
          </Form.Item>
        )}
        <Form.Item
          required
          label={msg('仓库名称')}
          validateStatus={duplicate ? 'error' : undefined}
          help={duplicate ? msg('仓库名称已存在') : undefined}
        >
          <Input
            aria-label={msg('仓库名称')}
            disabled={edit || busy}
            value={source.name}
            onChange={(e) => update({ name: e.target.value.trim() })}
            maxLength={63}
            placeholder={msg('小写字母、数字和短横线')}
          />
        </Form.Item>
        <>
          {offline ? (
            <>
              {!edit && (
                <Form.Item
                  label={msg('Chart 离线包')}
                  required
                  help={msg('仅支持 .tgz，最大 950 KiB。')}
                  validateStatus={file && !validFile ? 'error' : undefined}
                >
                  <input
                    type="file"
                    aria-label={msg('Chart 离线包')}
                    disabled={busy}
                    accept=".tgz"
                    onChange={(e) => {
                      setFile(e.target.files?.[0])
                      test.reset()
                      save.reset()
                    }}
                  />
                </Form.Item>
              )}
              <Form.Item label={msg('SHA-256 摘要')} validateStatus={validDigest ? undefined : 'error'}>
                <Input
                  disabled={edit || busy}
                  aria-label={msg('SHA-256 摘要')}
                  value={source.digest}
                  placeholder={msg('可选，sha256: 开头，后跟 64 位小写十六进制字符')}
                  onChange={(e) => update({ digest: e.target.value.trim() })}
                />
              </Form.Item>
            </>
          ) : (
            <>
              {git && !edit && ctx.features.agentenv && project && (
                <Form.Item label={msg('从项目库选择')} extra={msg('仅引用 HTTPS 地址，请独立配置只读凭据。')}>
                  <Select
                    aria-label={msg('从项目库选择')}
                    allowClear
                    showSearch
                    placeholder={msg('选择已有项目或手动填写地址')}
                    loading={library.isPending}
                    options={(library.data?.items || [])
                      .filter((x) => address(x.repo_url, 'git'))
                      .map((x) => ({ label: x.display_name || x.name, value: x.id }))}
                    onChange={(id) => update({ url: library.data?.items?.find((x) => x.id === id)?.repo_url || '' })}
                  />
                  <Problem error={library.error} retry={library.refetch} />
                </Form.Item>
              )}
              <Form.Item
                label={msg('仓库地址')}
                required
                extra={
                  source.type === 'oci'
                    ? msg('填写完整 OCI 地址，包含 Chart 名称。')
                    : msg('使用 HTTPS 地址，不能包含凭据、查询参数或片段。')
                }
                validateStatus={source.url && !valid ? 'error' : undefined}
              >
                <Input
                  aria-label={msg('仓库地址')}
                  disabled={edit || busy}
                  value={source.url}
                  placeholder={source.type === 'oci' ? 'oci://' : 'https://'}
                  onChange={(e) => update({ url: e.target.value.trim() })}
                />
              </Form.Item>
              <Form.Item
                label={msg('凭据 Secret')}
                extra={msg(
                  '引用控制平面部署空间中含 username 和 password 的 Secret。需标签 helm.kubecube.io/credential=true、注解 helm.kubecube.io/host=主机名（含端口）。',
                )}
              >
                <Input
                  aria-label={msg('凭据 Secret')}
                  placeholder={msg('公开仓库可留空')}
                  value={source.credential || ''}
                  onChange={(e) => update({ credential: e.target.value.trim() || undefined })}
                />
              </Form.Item>
            </>
          )}
        </>
        <Form.Item label={msg('授权项目')} extra={msg('可选择当前租户项目或输入项目 ID，留空表示暂不授权。')}>
          <Select
            mode="tags"
            aria-label={msg('授权项目')}
            options={options}
            value={source.projects || []}
            onChange={(projects) => update({ projects })}
            allowClear
          />
        </Form.Item>
        {test.isSuccess && <Alert type="success" showIcon title={msg('校验通过')} />}
        <Problem error={test.error || save.error} />
      </Form>
    </Modal>
  )
}
