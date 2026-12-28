import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { kubeTarget } from '@/domain/cluster-safety'
import { useQuery } from '@tanstack/react-query'
import { resourceApi } from '@/api/resource'
import { clusterPodDefinition } from '../platform-cluster/definitions'
import { Alert, Button, Select, Input, Space, Tag, Typography, message } from 'antd'
import { CloudDownload, FileCode2, Link, TerminalSquare } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { PageHeader } from '@/shell/components/PageHeader'
import { Card, CodeBlock, FieldGrid, Panel, PanelBody, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import { NavItem, userFacingError } from '../shared'
import { copyText, INSTALL_PATHS, quickCommands } from '@/domain/quick-commands'

function decodeBase64(value: string): string {
  const binary = atob(value.replace(/\s/g, ''))
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)))
}

function extractConfig(value: unknown): string {
  if (typeof value === 'string') {
    if (value.includes('apiVersion:') || value.includes('clusters:')) return value
    try {
      return decodeBase64(value)
    } catch {
      return value
    }
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (record.kind === 'Config') return JSON.stringify(record)
    for (const key of ['kubeconfig', 'config', 'content', 'data']) {
      if (typeof record[key] === 'string') return extractConfig(record[key])
    }
  }
  throw new Error(msg('服务端未返回有效的 kubeconfig 内容'))
}

async function readKubeconfig(payload: unknown): Promise<string> {
  const raw = payload instanceof Blob ? await payload.text() : payload
  if (typeof raw !== 'string') return extractConfig(raw)
  if (!raw.trim()) throw new Error(msg('下载的 kubeconfig 为空'))
  try {
    return extractConfig(JSON.parse(raw))
  } catch {
    return extractConfig(raw)
  }
}

function downloadText(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-yaml;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function ToolsPage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const scope = useScopeState()
  const [downloading, setDownloading] = useState(false)
  const [context, setContext] = useState('')
  const [pod, setPod] = useState('')
  const space = scope.allNamespaces ? '' : scope.namespace
  const podQuery = useQuery({
    queryKey: ['tool-pods', scope.cluster, space],
    enabled: Boolean(scope.cluster && space),
    queryFn: () =>
      resourceApi.list(
        { ...clusterPodDefinition, namespaced: true },
        { cluster: scope.cluster, namespace: space },
        { pageNum: 1, pageSize: 1000 },
        { silent: true },
      ),
  })
  const pods = (podQuery.data?.items || []).map((item) => ({ value: item.metadata.name }))
  const selectedPod = pods.some((p) => p.value === pod) ? pod : ''
  const [downloadError, setDownloadError] = useState('')

  const downloadKubeconfig = async () => {
    setDownloading(true)
    setDownloadError('')
    try {
      const response = await userApi.downloadKubeconfigs(scope.cluster || undefined)
      const content = await readKubeconfig(response.data)
      kubeTarget(content)
      downloadText(content, scope.cluster ? `kubeconfig-${scope.cluster}.yaml` : 'kubeconfig-all-clusters.yaml')
      void message.success(msg('kubeconfig 下载已开始，请按配置步骤完成安装'))
    } catch (reason) {
      setDownloadError(userFacingError(reason))
    } finally {
      setDownloading(false)
    }
  }

  const copy = async (value: string, what: string) => {
    // `navigator.clipboard` is unavailable outside a secure context; a failure
    // used to look like a success because nothing caught the rejection.
    if (await copyText(value)) void message.success(msg('{{0}}已复制', what))
    else void message.error(msg('复制失败，请手动选择并复制'))
  }

  const trigger = (action: 'yaml' | 'shell') => {
    if (ctx.actions.has(action)) void ctx.actions.invoke(action)
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('资源管理'), msg('常用工具')]}
        title={msg('常用工具')}
        description={msg('下载当前账户的 kubeconfig，在本地使用 kubectl 管理已授权资源。')}
        actions={
          <Button href="https://kubernetes.io/zh-cn/docs/tasks/tools/" target="_blank" rel="noopener noreferrer" icon={<Link size={14} />}>
            {msg('kubectl 官方文档')}
          </Button>
        }
      />
      {downloadError ? (
        <Alert className="mb-4" type="error" showIcon closable message={downloadError} onClose={() => setDownloadError('')} />
      ) : null}
      <Panel>
        <PanelBody>
          <FieldGrid>
            <div>
              <Space wrap className="mb-3">
                <SectionTitle>kubeconfig</SectionTitle>
                <Tag>{scope.cluster || msg('全部集群')}</Tag>
                {scope.namespace ? <Tag>{scope.namespace}</Tag> : null}
              </Space>
              <Typography.Paragraph type="secondary">
                {msg('配置文件包含当前账户的访问凭证，请妥善保管，不要提交到代码仓库或发送给他人。')}
              </Typography.Paragraph>
              <Space wrap>
                <Button
                  type="primary"
                  size="large"
                  icon={<CloudDownload size={15} />}
                  loading={downloading}
                  onClick={() => void downloadKubeconfig()}
                >
                  {downloading ? msg('正在生成…') : scope.cluster ? msg('下载当前集群 kubeconfig') : msg('下载全部集群 kubeconfig')}
                </Button>
                <Typography.Text type="secondary">
                  {msg('文件名：')}
                  {scope.cluster ? `kubeconfig-${scope.cluster}.yaml` : 'kubeconfig-all-clusters.yaml'}
                </Typography.Text>
              </Space>
            </div>
            <div>
              <SectionTitle className="mb-3">{msg('快捷入口')}</SectionTitle>
              {!scope.cluster && <p>{msg('请先在顶部工作空间中选择集群。')}</p>}
              {(!ctx.actions.has('yaml') || !ctx.actions.has('shell')) && (
                <p>
                  {!ctx.actions.has('yaml') ? msg('YAML 编排') + ' ' : ''}
                  {!ctx.actions.has('shell') ? 'Cloud Shell ' : ''}
                  {msg('入口不可用，请在插件控制台检查启用状态和使用权限。')}
                </p>
              )}
              <Space wrap>
                <Button
                  icon={<FileCode2 size={14} />}
                  disabled={!ctx.actions.has('yaml') || !scope.cluster}
                  onClick={() => trigger('yaml')}
                >
                  {msg('YAML 编排')}
                </Button>
                <Button
                  icon={<TerminalSquare size={14} />}
                  disabled={!ctx.actions.has('shell') || !scope.cluster}
                  onClick={() => trigger('shell')}
                >
                  Cloud Shell
                </Button>
              </Space>
            </div>
          </FieldGrid>
        </PanelBody>
      </Panel>

      <Panel className="mt-4">
        <PanelBody>
          <Section title={msg('安装 kubectl')}>
            <div className="grid gap-3 lg:grid-cols-3">
              {INSTALL_PATHS.map((entry) => (
                <Card key={entry.platform} tone="sunken">
                  <div className="mb-2 flex items-center justify-between">
                    <Typography.Text strong>{entry.platform}</Typography.Text>
                    <Button
                      type="text"
                      size="small"
                      aria-label={msg('复制 {{0}} 安装命令', entry.platform)}
                      onClick={() => void copy(entry.command, msg('{{0}} 安装命令', entry.platform))}
                    >
                      {msg('复制')}
                    </Button>
                  </div>
                  <CodeBlock plain maxHeight="none">
                    {entry.command}
                  </CodeBlock>
                  {entry.note ? (
                    <Typography.Text type="secondary" className="mt-2 block text-xs">
                      {entry.note}
                    </Typography.Text>
                  ) : null}
                </Card>
              ))}
            </div>
          </Section>
        </PanelBody>
      </Panel>

      <Panel className="mt-4">
        <PanelBody>
          <Section title={msg('配置 kubectl')}>
            <ol className="m-0 list-decimal pl-5 text-xs leading-relaxed text-ink-weak">
              <li>
                {msg('安装 kubectl，并执行')} <code>kubectl version --client</code> {msg('验证版本。')}
              </li>
              <li>
                {msg('备份已有的')} <code>~/.kube/config</code>
                {msg('；如果已在使用其他集群，可把新配置另存为独立文件，用')} <code>--kubeconfig</code> {msg('指定，避免覆盖原有上下文。')}
              </li>
              <li>
                {msg('将下载文件重命名为')} <code>config</code> {msg('并移动到')} <code>~/.kube/config</code>
                {msg('。')}
              </li>
              <li>
                {msg('执行')} <code>kubectl config view</code> {msg('确认当前上下文。')}
              </li>
            </ol>
          </Section>
        </PanelBody>
      </Panel>

      <Panel className="mt-4">
        <PanelBody>
          <Section title={msg('常用命令速查')} description={msg('先核对 kubectl 当前上下文。写入前请检查文件内的集群级资源和空间。')}>
            <Space wrap className="mb-3">
              <span>
                {scope.cluster || msg('未选集群')} / {space || msg('请先选择具体空间')}
              </span>
              <Select
                showSearch
                allowClear
                className="min-w-48"
                aria-label={msg('选择诊断 Pod')}
                placeholder={msg('选择诊断 Pod')}
                value={selectedPod || undefined}
                options={pods}
                onChange={setPod}
                disabled={!space}
                loading={podQuery.isLoading}
              />
              <Input
                aria-label={msg('本机目标上下文')}
                placeholder={msg('填写本机目标上下文')}
                value={context}
                onChange={(e) => setContext(e.target.value)}
              />
            </Space>
            {podQuery.isError && <Button onClick={() => void podQuery.refetch()}>{msg('重新加载 Pod')}</Button>}
            <div className="grid gap-3 lg:grid-cols-2">
              {quickCommands(space)
                .map((entry) => ({
                  ...entry,
                  command: entry.command
                    .replace('<pod-name>', selectedPod || '<pod-name>')
                    .replace('<context>', /^[a-zA-Z0-9_][a-zA-Z0-9_./:@-]*$/.test(context) ? context : '<context>'),
                }))
                .map((entry) => (
                  <Card key={entry.id}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <Typography.Text strong>{entry.title}</Typography.Text>
                      <Button
                        type="text"
                        size="small"
                        aria-label={msg('复制{{0}}命令', entry.title)}
                        disabled={entry.command.includes('<') || (entry.id === 'apply' && !scope.cluster)}
                        onClick={() => void copy(entry.command, msg('{{0}}命令', entry.title))}
                      >
                        {msg('复制')}
                      </Button>
                    </div>
                    <CodeBlock maxHeight="none" className="p-2">
                      {entry.command}
                    </CodeBlock>
                    <Typography.Text type="secondary" className="mt-2 block text-xs">
                      {entry.description}
                    </Typography.Text>
                  </Card>
                ))}
            </div>
          </Section>
        </PanelBody>
      </Panel>

      <Alert
        className="mt-4"
        type="warning"
        showIcon
        message={msg('安全提示')}
        description={msg('仅管理已授权资源。kubeconfig 泄露后请立即联系管理员重置凭证。')}
      />
    </div>
  )
}

export const toolsPlugin: Plugin.Object<void> = {
  name: 'kubecube-tools',
  inject: ['ui', 'scope', 'actions'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-tools',
      order: 95,
      area: 'control',
      path: '/control/bootstrap',
      label: '常用工具',
      component: (navProps) => <NavItem navProps={navProps} path="/control/bootstrap" label={msg('常用工具')} icon={TerminalSquare} />,
    })
    ctx.ui.place('page', {
      id: 'tools-page',
      order: 55,
      path: '/control/bootstrap',
      area: 'control',
      label: '常用工具',
      showScope: true,
      component: () => <ToolsPage ctx={ctx} />,
    })
  },
}
