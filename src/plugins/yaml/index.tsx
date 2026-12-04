import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Button, Drawer, Space, Typography, message } from 'antd'
import { FileCode2, Play, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
import { MonacoYamlEditor } from '@/shell/components/MonacoYamlEditor'
import { useScopeState } from '@/shell/scope-service'
import { toYAML, parseYAMLAPIDocuments } from '@/utils/yaml'
import { createOverlayController, NavActionItem, useOverlay, userFacingError } from '../shared'

interface YamlOverlayPayload {
  content?: string
}

function defaultYaml(namespace: string): string {
  return toYAML({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'app-config', namespace: namespace || 'default' },
    data: { 'app.properties': 'env=production\nlogLevel=info' },
  })
}

function YamlComposerSession({
  ctx,
  controller,
  scope,
  initialContent,
}: {
  ctx: Context
  controller: ReturnType<typeof createOverlayController<YamlOverlayPayload>>
  scope: ReturnType<typeof useScopeState>
  initialContent: string
}) {
  const [content, setContent] = useState(initialContent)
  const [checking, setChecking] = useState(false)
  const [deploying, setDeploying] = useState(false)
  const [error, setError] = useState('')

  const documents = () => {
    const objects = parseYAMLAPIDocuments(content)
    return { objects }
  }

  const dryRun = async () => {
    setChecking(true)
    setError('')
    try {
      await resourceApi.deployYaml(scope.cluster, documents(), true)
      void message.success('Dry Run 校验通过')
    } catch (reason) {
      setError(userFacingError(reason))
    } finally {
      setChecking(false)
    }
  }

  const deploy = async () => {
    setDeploying(true)
    setError('')
    try {
      await resourceApi.deployYaml(scope.cluster, documents(), false)
      void message.success('YAML 已成功编排')
      controller.close()
    } catch (reason) {
      setError(userFacingError(reason))
    } finally {
      setDeploying(false)
    }
  }

  return (
    <Drawer
      open
      placement="right"
      width="min(980px, 96vw)"
      title="YAML 编排"
      destroyOnHidden
      onClose={controller.close}
      footer={
        <Space className="w-full justify-end">
          <Button onClick={controller.close}>取消</Button>
          <Button icon={<ShieldCheck size={14} />} loading={checking} disabled={!scope.cluster} onClick={() => void dryRun()}>
            Dry Run 校验
          </Button>
          <Button type="primary" icon={<Play size={14} />} loading={deploying} disabled={!scope.cluster} onClick={() => void deploy()}>
            立即编排
          </Button>
        </Space>
      }
    >
      <Space orientation="vertical" size={12} className="w-full">
        <Typography.Text type="secondary">支持多文档 YAML，目标集群：{scope.cluster || '未选择'}</Typography.Text>
        {!scope.cluster ? <Alert type="warning" showIcon message="请先选择集群" /> : null}
        {error ? <Alert type="error" showIcon message={error} /> : null}
        <MonacoYamlEditor ctx={ctx} value={content} onChange={setContent} height="calc(100vh - 220px)" ariaLabel="YAML 编排编辑器" />
      </Space>
    </Drawer>
  )
}

function YamlComposerDrawer({
  ctx,
  controller,
}: {
  ctx: Context
  controller: ReturnType<typeof createOverlayController<YamlOverlayPayload>>
}) {
  const scope = useScopeState()
  const overlay = useOverlay(controller)
  if (!overlay.open) return null
  return (
    <YamlComposerSession
      key={`${scope.namespace}:${overlay.payload?.content || ''}`}
      ctx={ctx}
      controller={controller}
      scope={scope}
      initialContent={overlay.payload?.content || defaultYaml(scope.namespace)}
    />
  )
}

export const yamlPlugin: Plugin.Object<void> = {
  name: 'kubecube-yaml',
  inject: ['ui', 'scope', 'actions', 'theme'],
  apply(ctx: Context) {
    const controller = createOverlayController<YamlOverlayPayload>()
    ctx.actions.register('yaml', (payload) => {
      const content = typeof payload === 'string' ? payload : (payload as YamlOverlayPayload | undefined)?.content
      controller.open({ content: content || defaultYaml(ctx.scope.namespace) })
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-yaml-action',
      order: 60,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavActionItem navProps={navProps} ctx={ctx} action="yaml" label="YAML 编排" icon={FileCode2} />,
    })
    ctx.ui.place('floating', {
      id: 'yaml-composer',
      order: 20,
      component: () => <YamlComposerDrawer ctx={ctx} controller={controller} />,
    })
  },
}
