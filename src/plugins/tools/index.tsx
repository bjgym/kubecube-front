import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Button, Input, Space, Tag, Typography, message } from 'antd'
import { CloudDownload, FileCode2, Link, TerminalSquare } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { PageHeader } from '@/shell/components/PageHeader'
import { FieldGrid, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import { NavItem, userFacingError } from '../shared'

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
    for (const key of ['kubeconfig', 'config', 'content', 'data']) {
      if (typeof record[key] === 'string') return extractConfig(record[key])
    }
  }
  throw new Error('服务端未返回有效的 kubeconfig 内容')
}

async function readKubeconfig(payload: unknown): Promise<string> {
  const raw = payload instanceof Blob ? await payload.text() : payload
  if (typeof raw !== 'string') return extractConfig(raw)
  if (!raw.trim()) throw new Error('下载的 kubeconfig 为空')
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
  const scope = useScopeState()
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const downloadKubeconfig = async () => {
    setDownloading(true)
    setDownloadError('')
    try {
      const response = await userApi.downloadKubeconfigs()
      const content = await readKubeconfig(response.data)
      downloadText(content, 'config.yaml')
      void message.success('kubeconfig 已下载，请按配置步骤完成安装')
    } catch (reason) {
      setDownloadError(userFacingError(reason))
    } finally {
      setDownloading(false)
    }
  }

  const trigger = (action: 'yaml' | 'shell') => {
    if (ctx.actions.has(action)) void ctx.actions.invoke(action)
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源管理', '常用工具']}
        title="常用工具"
        description="下载专属 kubeconfig，在本地终端或浏览器中管理已授权的 Kubernetes 资源。"
        actions={
          <Button href="https://kubernetes.io/zh-cn/docs/tasks/tools/" target="_blank" rel="noopener noreferrer" icon={<Link size={14} />}>
            kubectl 官方文档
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
                <Typography.Title level={4} className="!mb-0">
                  kubeconfig
                </Typography.Title>
                <Tag>{scope.cluster || '未选择集群'}</Tag>
                {scope.namespace ? <Tag>{scope.namespace}</Tag> : null}
              </Space>
              <Typography.Paragraph type="secondary">
                配置文件包含当前账户的访问凭证，请妥善保管，不要提交到代码仓库或发送给他人。
              </Typography.Paragraph>
              <Space wrap>
                <Button
                  type="primary"
                  size="large"
                  icon={<CloudDownload size={15} />}
                  loading={downloading}
                  onClick={() => void downloadKubeconfig()}
                >
                  {downloading ? '正在生成…' : '下载 kubeconfig'}
                </Button>
                <Typography.Text type="secondary">文件名：config.yaml</Typography.Text>
              </Space>
            </div>
            <div>
              <Typography.Title level={4} className="!mb-3">
                快捷入口
              </Typography.Title>
              <Space wrap>
                <Button
                  icon={<FileCode2 size={14} />}
                  disabled={!ctx.actions.has('yaml') || !scope.cluster}
                  onClick={() => trigger('yaml')}
                >
                  YAML 编排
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
          <Section title="配置 kubectl">
            <ol className="m-0 list-decimal pl-5 text-xs leading-relaxed text-ink-weak">
              <li>
                安装 kubectl，并执行 <code>kubectl version --client</code> 验证版本。
              </li>
              <li>
                备份已有的 <code>~/.kube/config</code>。
              </li>
              <li>
                将下载文件重命名为 <code>config</code> 并移动到 <code>~/.kube/config</code>。
              </li>
              <li>
                执行 <code>kubectl config view</code> 确认当前上下文。
              </li>
            </ol>
            <div className="mt-4">
              <Typography.Text strong>安装命令</Typography.Text>
              <pre className="mt-2 mb-0 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line-soft bg-lane p-3 font-mono text-xs text-ink">{`Windows: winget install -e --id Kubernetes.kubectl\nmacOS:   brew install kubectl\nLinux:   参考 https://kubernetes.io/zh-cn/docs/tasks/tools/`}</pre>
            </div>
            <div className="mt-4">
              <Space className="w-full">
                <Input readOnly value={`kubectl get pods -n ${scope.namespace || 'default'}`} />
                <Button
                  onClick={() =>
                    navigator.clipboard
                      .writeText(`kubectl get pods -n ${scope.namespace || 'default'}`)
                      .then(() => message.success('命令已复制'))
                  }
                >
                  复制
                </Button>
              </Space>
            </div>
          </Section>
        </PanelBody>
      </Panel>

      <Alert
        className="mt-4"
        type="warning"
        showIcon
        message="安全提示"
        description="仅管理已授权资源。kubeconfig 泄露后请立即联系管理员重置凭证。"
      />
    </div>
  )
}

export const toolsPlugin: Plugin.Object<void> = {
  name: 'kubecube-tools',
  inject: ['ui', 'scope'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-tools',
      order: 95,
      area: 'control',
      path: '/control/bootstrap',
      label: '常用工具',
      component: (navProps) => <NavItem navProps={navProps} path="/control/bootstrap" label="常用工具" icon={TerminalSquare} />,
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
