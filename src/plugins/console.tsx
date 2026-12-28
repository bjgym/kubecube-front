import { useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Modal, Alert, Button, Divider, Drawer, Input, Popover, Space, Switch, Tag, Typography, Upload, message } from 'antd'
import { Puzzle, RefreshCw, ShieldCheck, Upload as UploadIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import type { PluginStatus } from '@/shell/plugin-manager.ts'
import { PluginCenterUnavailableError, type RemotePlugin } from '@/shell/plugin-center.ts'
import type { InstalledPlugin } from '@/shell/runtime-plugins.ts'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { compactNavigation, useMediaQuery } from '@/shell/use-media-query'
import './console.css'

const CONSOLE_POSITION_KEY = 'kubecube-cordis.console-position'

function usePluginStatuses(ctx: Context): readonly PluginStatus[] {
  return useSyncExternalStore(
    (listener) => ctx.plugins.subscribe(listener),
    () => ctx.plugins.list(),
  )
}

function useRuntimePlugins(ctx: Context): readonly InstalledPlugin[] {
  return useSyncExternalStore(
    (listener) => ctx.runtimePlugins.subscribe(listener),
    () => ctx.runtimePlugins.list(),
  )
}

function readPosition(): { left: number; top: number } | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(CONSOLE_POSITION_KEY) || 'null') as unknown
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>
      if (typeof record.left === 'number' && typeof record.top === 'number') return { left: record.left, top: record.top }
    }
  } catch {
    // Use the default anchor.
  }
  return undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function PluginConsole({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const statuses = usePluginStatuses(ctx)
  const runtimeItems = useRuntimePlugins(ctx)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(readPosition)
  const docked = useMediaQuery(compactNavigation)
  const [busy, setBusy] = useState('')
  const [actionError, setActionError] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [centerItems, setCenterItems] = useState<RemotePlugin[]>([])
  const [centerLoading, setCenterLoading] = useState(false)
  const [centerUnavailable, setCenterUnavailable] = useState(false)
  const drag = useRef({ active: false, moved: false, pointerId: -1, startX: 0, startY: 0, left: 0, top: 0 })

  const refreshCenter = useCallback(async () => {
    setCenterLoading(true)
    setActionError('')
    setCenterUnavailable(false)
    try {
      setCenterItems(await ctx.pluginCenter.list())
    } catch (error) {
      if (error instanceof PluginCenterUnavailableError) setCenterUnavailable(true)
      else setActionError(errorMessage(error))
    } finally {
      setCenterLoading(false)
    }
  }, [ctx])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void refreshCenter()
  }, [open, refreshCenter])

  const run = async (id: string, task: () => Promise<unknown>, success?: string) => {
    setBusy(id)
    setActionError('')
    try {
      await task()
      if (success) void message.success(success)
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const pointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    const { left, top } = target.getBoundingClientRect()
    drag.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left,
      top,
    }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current.active || drag.current.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.current.startX
    const deltaY = event.clientY - drag.current.startY
    if (!drag.current.moved && Math.abs(deltaX) + Math.abs(deltaY) <= 4) return
    drag.current.moved = true
    setPosition({
      left: Math.max(8, Math.min(window.innerWidth - 56, drag.current.left + deltaX)),
      top: Math.max(48, Math.min(window.innerHeight - 56, drag.current.top + deltaY)),
    })
  }

  const pointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (drag.current.pointerId !== event.pointerId) return
    drag.current.active = false
    event.currentTarget.releasePointerCapture(event.pointerId)
    if (!drag.current.moved || !position) return
    try {
      localStorage.setItem(CONSOLE_POSITION_KEY, JSON.stringify(position))
    } catch {
      // Position persistence is optional.
    }
  }

  const installedNames = new Set(runtimeItems.map((item) => item.name))
  const panel = (
    <div className="plugin-console-panel">
      <div>
        {!docked && (
          <Typography.Title level={4} className="!mb-0 !text-base">
            {msg('插件控制台')}
          </Typography.Title>
        )}
        <Typography.Text type="secondary">{msg('停用只隐藏本浏览器里的对应入口，不会修改集群。可在此重新启用。')}</Typography.Text>
      </div>
      {actionError ? <Alert type="error" showIcon closable message={actionError} onClose={() => setActionError('')} /> : null}

      <section className="plugin-console-section" aria-labelledby="builtin-plugins">
        <Typography.Text id="builtin-plugins" strong>
          {msg('内置插件')}
        </Typography.Text>
        {statuses.map((status) => (
          <div className="plugin-console-row" key={status.name}>
            <span className="plugin-console-label">
              <strong title={status.name}>{msg(status.label)}</strong>
              {status.core ? <Tag color={toneTagColor('info')}>{msg('内置')}</Tag> : null}
              {status.locked ? <Tag>{msg('锁定')}</Tag> : null}
              {status.feature ? <Tag color={toneTagColor('info')}>{status.feature}</Tag> : null}
            </span>
            <Switch
              aria-label={msg(status.label)}
              size={docked ? 'default' : 'small'}
              checked={status.active}
              disabled={status.core || status.locked || busy === status.name}
              checkedChildren={msg('运行')}
              unCheckedChildren={msg('停用')}
              onChange={(checked) =>
                void run(
                  status.name,
                  () => (checked ? ctx.plugins.activate(status.name) : ctx.plugins.deactivate(status.name)),
                  checked ? msg('{{0}} 已激活', msg(status.label)) : msg('{{0}} 已停用', msg(status.label)),
                )
              }
            />
          </div>
        ))}
      </section>

      <Divider className="!my-0" />

      <section className="plugin-console-section" aria-labelledby="runtime-plugins">
        <Typography.Text id="runtime-plugins" strong>
          {msg('URL 直装')}
        </Typography.Text>
        <div className="plugin-console-url">
          <Input
            placeholder="/dev-plugins/hello-kubecube.js"
            aria-label={msg('运行时插件 URL')}
            value={urlInput}
            disabled={Boolean(busy)}
            onChange={(event) => setUrlInput(event.target.value)}
            onPressEnter={() => {
              if (urlInput.trim()) void run('install-url', () => ctx.runtimePlugins.install(urlInput.trim()), msg('运行时插件已安装'))
            }}
          />
          <Button
            type="primary"
            loading={busy === 'install-url'}
            disabled={!urlInput.trim() || Boolean(busy)}
            onClick={() => void run('install-url', () => ctx.runtimePlugins.install(urlInput.trim()), msg('运行时插件已安装'))}
          >
            {msg('安装')}
          </Button>
        </div>
        {runtimeItems.length ? (
          runtimeItems.map((item) => (
            <div className="plugin-console-row" key={item.name}>
              <span className="plugin-console-label">
                <strong title={item.url}>{item.label}</strong>
                <StatusBadge tone={item.error ? 'danger' : 'success'}>{item.error ? msg('加载失败') : msg('运行中')}</StatusBadge>
              </span>
              <Button
                size="small"
                danger
                loading={busy === `uninstall-${item.name}`}
                onClick={() => void run(`uninstall-${item.name}`, () => ctx.runtimePlugins.uninstall(item.name), msg('运行时插件已卸载'))}
              >
                {msg('从本浏览器卸载')}
              </Button>
            </div>
          ))
        ) : (
          <Typography.Text type="secondary">{msg('暂无运行时插件。')}</Typography.Text>
        )}
      </section>

      <Divider className="!my-0" />

      <section className="plugin-console-section" aria-labelledby="plugin-center">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Typography.Text id="plugin-center" strong>
            {msg('插件中心')}
          </Typography.Text>
          <Space>
            <Upload
              accept=".js"
              showUploadList={false}
              beforeUpload={(file) => {
                void run(
                  'upload',
                  async () => {
                    await ctx.pluginCenter.upload(file)
                    await refreshCenter()
                  },
                  msg('插件已上传'),
                )
                return false
              }}
            >
              <Button size="small" icon={<UploadIcon size={13} />} loading={busy === 'upload'} disabled={centerUnavailable}>
                {msg('上传 .js')}
              </Button>
            </Upload>
            <Button size="small" icon={<RefreshCw size={13} />} loading={centerLoading} onClick={() => void refreshCenter()}>
              {msg('刷新')}
            </Button>
          </Space>
        </div>
        {centerLoading ? (
          <Typography.Text type="secondary">{msg('正在加载插件中心…')}</Typography.Text>
        ) : centerUnavailable ? (
          <Typography.Text type="secondary">{msg('当前部署未提供插件中心，可通过 URL 直装运行时插件。')}</Typography.Text>
        ) : centerItems.length ? (
          centerItems.map((item) => {
            const installed = installedNames.has(item.name)
            return (
              <div className="plugin-console-row" key={item.name}>
                <span className="plugin-console-label">
                  <strong title={`${item.filename} · ${(item.size / 1024).toFixed(1)} KB`}>{item.name}</strong>
                  {installed ? <StatusBadge tone="success">{msg('已安装')}</StatusBadge> : null}
                </span>
                <div className="plugin-console-actions">
                  <Button
                    size="small"
                    type={installed ? 'default' : 'primary'}
                    loading={busy === `center-${item.name}`}
                    onClick={() =>
                      void run(
                        `center-${item.name}`,
                        () => (installed ? ctx.runtimePlugins.uninstall(item.name) : ctx.pluginCenter.install(item.name)),
                        installed ? msg('插件已卸载') : msg('插件已安装'),
                      )
                    }
                  >
                    {installed ? msg('从本浏览器卸载') : msg('安装')}
                  </Button>
                  <Button
                    size="small"
                    danger
                    loading={busy === `delete-${item.name}`}
                    onClick={() =>
                      Modal.confirm({
                        title: msg('从中心删除') + ' ' + item.name + msg('？'),
                        content: msg('删除后，其他用户将无法再从中心安装此文件。已安装的浏览器副本不会自动卸载。'),
                        okText: msg('从中心删除'),
                        okButtonProps: { danger: true },
                        cancelText: msg('取消'),
                        onOk: () =>
                          run(
                            'delete-' + item.name,
                            async () => {
                              await ctx.pluginCenter.remove(item.name)
                              await refreshCenter()
                            },
                            msg('插件已从中心删除'),
                          ),
                      })
                    }
                  >
                    {msg('从中心删除')}
                  </Button>
                </div>
              </div>
            )
          })
        ) : (
          <Typography.Text type="secondary">{msg('插件中心为空。')}</Typography.Text>
        )}
      </section>
    </div>
  )

  if (docked) {
    return (
      <div data-testid="plugin-console">
        <button type="button" className="plugin-console-fab" aria-label={msg('打开插件控制台')} onClick={() => setOpen(true)}>
          <Puzzle size={20} />
        </button>
        <Drawer
          title={msg('插件控制台')}
          destroyOnHidden
          placement="left"
          open={open}
          onClose={() => setOpen(false)}
          size="min(520px, 100vw)"
          closable={{ placement: 'end' }}
        >
          {panel}
        </Drawer>
      </div>
    )
  }

  return (
    <div
      className={position ? 'plugin-console-anchor' : undefined}
      style={position && { left: `clamp(72px, ${position.left}px, 100vw - 56px)`, top: `clamp(48px, ${position.top}px, 100dvh - 56px)` }}
      data-testid="plugin-console"
    >
      <Popover
        content={panel}
        trigger="click"
        placement="right"
        open={open}
        onOpenChange={setOpen}
        title={
          <Space>
            <ShieldCheck size={15} />
            {msg('插件生命周期')}
          </Space>
        }
      >
        <button
          className="plugin-console-fab"
          type="button"
          aria-label={msg('打开插件控制台')}
          title={msg('插件控制台')}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onClick={(event) => {
            if (!drag.current.moved) return
            drag.current.moved = false
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          <Puzzle size={20} />
        </button>
      </Popover>
    </div>
  )
}

export const consolePlugin: Plugin.Object<void> = {
  name: 'kubecube-console',
  inject: ['ui', 'plugins', 'runtimePlugins', 'pluginCenter'],
  apply(ctx: Context) {
    ctx.ui.place('floating', {
      id: 'plugin-console',
      order: 1,
      component: () => <PluginConsole ctx={ctx} />,
    })
  },
}
