import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Button, Drawer, Space, Typography, Modal, Select, message } from 'antd'
import { exampleYaml, runYamlBatch, yamlItems, yamlResultLink, type YamlOutcome } from '@/domain/yaml-create'
import { resourceConfigs } from '@/config/resources'
import { useQueryClient } from '@tanstack/react-query'
import { FileCode2, Play, ShieldCheck } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { resourceApi } from '@/api/resource'
import { MonacoYamlEditor } from '@/shell/components/MonacoYamlEditor'
import { useScopeState } from '@/shell/scope-service'
import { createOverlayController, NavActionItem, useOverlay } from '../shared'

interface YamlOverlayPayload {
  content?: string
  resource?: string
}

function YamlComposerSession({
  ctx,
  controller,
  scope,
  initialContent,
  entry,
}: {
  ctx: Context
  controller: ReturnType<typeof createOverlayController<YamlOverlayPayload>>
  scope: ReturnType<typeof useScopeState>
  initialContent: string
  entry?: string
}) {
  const msg = useMessage()

  const [content, setContent] = useState(initialContent)
  const [opened] = useState(() => ({ cluster: scope.cluster, namespace: scope.namespace, search: ctx.router.search }))
  const [mode, setMode] = useState<'checking' | 'creating'>()
  const locked = useRef(false)
  const [reveal, setReveal] = useState<{ line: number }>()
  const [modal, holder] = Modal.useModal()
  const [results, setResults] = useState<YamlOutcome[]>([])
  const [created, setCreated] = useState<YamlOutcome[]>([])
  const [checked, setChecked] = useState(false)
  const queryClient = useQueryClient()
  const items = useMemo(() => yamlItems(content, opened.namespace), [content, opened.namespace])
  const pending = items.filter((item) => !created.some((row) => row.item.id === item.id))
  const valid = pending.length > 0 && items.every((item) => !item.problem)
  const ready = !!scope.cluster && opened.cluster === scope.cluster && opened.namespace === scope.namespace && !scope.loading
  const dirty = content !== initialContent && (!items.length || pending.length > 0)
  const confirm = (action: () => void, title: string) => {
    if (locked.current) return
    if (!dirty) return action()
    modal.confirm({ title, okText: msg('放弃修改'), cancelText: msg('继续编辑'), onOk: action })
  }
  const close = () => confirm(() => controller.close(), msg('放弃未创建的 YAML 修改？'))
  const change = (value: string) => {
    if (value === content || locked.current) return
    setContent(value)
    setResults([])
    setChecked(false)
  }
  const run = async (dryRun: boolean) => {
    if (!ready || !valid || locked.current || (!dryRun && !checked)) return
    locked.current = true
    setMode(dryRun ? 'checking' : 'creating')
    setResults([])
    setChecked(false)
    try {
      const batch = await runYamlBatch(
        pending,
        created,
        dryRun,
        (object, check) => resourceApi.deployYaml(opened.cluster, { objects: [object] }, check),
        (result) => {
          setResults((previous) => [...previous, result])
          if (result.created) {
            setCreated((previous) => [...previous, result])
            void queryClient.invalidateQueries({ queryKey: ['resource-list', result.item.key] })
          }
        },
      )
      if (batch.every((row) => !row.error)) {
        if (dryRun) setChecked(true)
        void message.success(dryRun ? msg('Dry Run 校验通过') : msg('已创建') + ' ' + batch.length + (' ' + msg('个对象')))
      }
    } finally {
      locked.current = false
      setMode(undefined)
    }
  }

  return (
    <Drawer
      open
      placement="right"
      width="min(980px, 96vw)"
      title={msg('YAML 编排')}
      destroyOnHidden
      onClose={close}
      closable={!mode}
      keyboard={!mode}
      footer={
        <Space wrap className="w-full justify-end">
          <Button disabled={!!mode} onClick={close}>
            {created.length && !pending.length ? msg('完成') : msg('取消')}
          </Button>
          <Button
            icon={<ShieldCheck size={14} />}
            loading={mode === 'checking'}
            disabled={!ready || !!mode || !valid}
            onClick={() => void run(true)}
          >
            {msg('Dry Run 校验')}
          </Button>
          <Button
            type="primary"
            icon={<Play size={14} />}
            loading={mode === 'creating'}
            disabled={!ready || !!mode || !checked || !valid}
            onClick={() => void run(false)}
          >
            {created.length ? msg('仅创建剩余对象') : msg('创建对象')}
            {msg('（')}
            {pending.length}
            {msg('）')}
          </Button>
        </Space>
      }
    >
      <Space orientation="vertical" size={12} className="w-full">
        {holder}
        <Typography.Text type="secondary">
          {msg('目标集群：')}
          {opened.cluster || msg('未选择')} · {opened.namespace || msg('全部空间，需逐项指定目标空间')}
          {msg('。仅创建，不覆盖已有对象。先校验再创建，修改后需重新校验。')}
        </Typography.Text>
        {!ready && <Alert type="warning" showIcon message={msg('目标已变化或未选集群。请先核对集群和空间，再重新打开编排。')} />}
        <Space wrap>
          <Select<string>
            style={{ width: 230 }}
            disabled={!!mode}
            placeholder={msg('载入示例（当前入口') + ' ' + (entry || 'YAML') + msg('）')}
            value={undefined}
            options={resourceConfigs.filter((c) => c.canCreate || c.key === 'pods').map((c) => ({ label: msg(c.title), value: c.key }))}
            onChange={(value) => confirm(() => change(exampleYaml(value, opened.namespace)), msg('载入示例会替换当前草稿，是否继续？'))}
          />
          <Button disabled={!!mode} onClick={() => confirm(() => change(''), msg('确认清空草稿？'))}>
            {msg('清空编辑器')}
          </Button>
        </Space>
        {created.length > 0 && (
          <div>
            {msg('已创建（不会重复提交）')}
            {created.map(({ item }) => {
              const link = yamlResultLink(item, opened.search)
              return (
                <div key={item.id}>
                  {item.kind} · {item.namespace || msg('集群范围')} · {item.name}{' '}
                  {link && (
                    <a target="_blank" rel="noreferrer" href={link}>
                      {msg('查看详情')}
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {!items.length && <Alert type="info" message={msg('请输入 YAML 内容或载入示例')} />}
        <div className="max-h-44 overflow-auto" aria-live="polite">
          {pending.map((item) => {
            const result = results.find((row) => row.item.id === item.id)
            const problem = item.problem || result?.error
            return (
              <div key={item.index}>
                <Button type="link" onClick={() => setReveal({ line: item.line })}>
                  {msg('文档')} {item.index} {msg('· 第')} {item.line} {msg('行')}
                </Button>
                {item.kind} · {item.name} · {item.namespace || msg('未指定空间（核对集群级资源）')} ·{' '}
                <Typography.Text type={problem ? 'danger' : result ? 'success' : 'secondary'}>
                  {problem || (result ? msg('校验通过') : mode ? msg('处理中') : msg('待校验'))}
                </Typography.Text>
              </div>
            )
          })}
        </div>
        <MonacoYamlEditor
          ctx={ctx}
          value={content}
          reveal={reveal}
          readOnly={!!mode}
          onChange={change}
          height="max(280px, calc(100vh - 385px))"
          ariaLabel={msg('YAML 编排编辑器')}
        />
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
      entry={overlay.payload?.resource}
      ctx={ctx}
      controller={controller}
      scope={scope}
      initialContent={overlay.payload?.content ?? exampleYaml(overlay.payload?.resource || 'configmaps', scope.namespace)}
    />
  )
}

export const yamlPlugin: Plugin.Object<void> = {
  name: 'kubecube-yaml',
  inject: ['ui', 'scope', 'actions', 'theme', 'router'],
  apply(ctx: Context) {
    const controller = createOverlayController<YamlOverlayPayload>()
    ctx.actions.register('yaml', (payload) => {
      const input = typeof payload === 'string' ? { content: payload } : (payload as YamlOverlayPayload | undefined)
      controller.open(input ?? {})
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-yaml-action',
      order: 60,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavActionItem navProps={navProps} ctx={ctx} action="yaml" label={msg('YAML 编排')} icon={FileCode2} />,
    })
    ctx.ui.place('floating', {
      id: 'yaml-composer',
      order: 20,
      component: () => <YamlComposerDrawer ctx={ctx} controller={controller} />,
    })
  },
}
