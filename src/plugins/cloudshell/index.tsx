import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Button, Drawer, Space, Tag, Typography } from 'antd'
import { RefreshCw, TerminalSquare } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { webconsoleApi } from '@/api/observability'
import { useScopeState } from '@/shell/scope-service'
import { createOverlayController, NavActionItem, record, useOverlay, userFacingError } from '../shared'

/**
 * Reads a declared token role from the document at call time.
 *
 * xterm builds its theme from concrete colours — it paints a canvas and cannot
 * resolve a CSS variable — so the role has to be looked up once here rather
 * than written as a literal. The fallback keeps the terminal usable if the
 * stylesheet has not loaded yet.
 */
function readRole(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

interface ShellPayload {
  cluster?: string
  namespace?: string
  pod?: string
  container?: string
}

interface SocketLike {
  readyState: number
  send(data: string): void
  close(): void
  onopen: ((event: Event) => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onclose: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
}

type Status = 'connecting' | 'connected' | 'error'
type TerminalInstance = import('@xterm/xterm').Terminal
type FitAddonInstance = import('@xterm/addon-fit').FitAddon

function sessionId(response: unknown): string {
  const value = record(response)
  return String(value.id || value.sessionId || value.sessionID || '')
}

function CloudShellSession({
  ctx,
  controller,
  session,
}: {
  ctx: Context
  controller: ReturnType<typeof createOverlayController<ShellPayload>>
  session: Required<Pick<ShellPayload, 'cluster' | 'namespace' | 'pod' | 'container'>>
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let cancelled = false
    let terminal: TerminalInstance | undefined
    let fitAddon: FitAddonInstance | undefined
    let socket: SocketLike | undefined
    let resizeObserver: ResizeObserver | undefined
    const cleanup = () => {
      resizeObserver?.disconnect()
      resizeObserver = undefined
      if (socket) {
        const current = socket
        socket = undefined
        try {
          current.close()
        } catch {
          // The socket may already be closed.
        }
      }
      terminal?.dispose()
      terminal = undefined
      fitAddon = undefined
    }

    const connect = async () => {
      setStatus('connecting')
      setError('')
      try {
        if (!session.cluster) throw new Error('请先选择集群')
        const [xterm, fitModule, socketModule] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
          import('sockjs-client'),
          import('@xterm/xterm/css/xterm.css'),
        ])
        if (cancelled) return
        const container = hostRef.current
        if (!container) throw new Error('终端容器尚未就绪')
        terminal = new xterm.Terminal({
          cursorBlink: true,
          fontSize: 13,
          lineHeight: 1.45,
          fontFamily: 'SFMono-Regular, Consolas, monospace',
          theme: {
            // The terminal palette is a fixed dark surface in both themes; it
            // reads the terminal roles so the shell, this drawer and the
            // agentenv PTY previews stay one terminal.
            background: readRole('--color-terminal-bg', '#101828'),
            foreground: readRole('--color-terminal-ink', '#e4e7ec'),
            cursor: '#8490ff',
            selectionBackground: '#344054',
            green: '#6ce9a6',
            yellow: '#fec84b',
            blue: '#84adff',
          },
        })
        fitAddon = new fitModule.FitAddon()
        terminal.loadAddon(fitAddon)
        terminal.open(container)
        fitAddon.fit()
        terminal.focus()
        resizeObserver = new ResizeObserver(() => fitAddon?.fit())
        resizeObserver.observe(container)
        terminal.onResize(({ cols, rows }) => {
          if (socket?.readyState === 1) socket.send(JSON.stringify({ Op: 'resize', Cols: cols, Rows: rows }))
        })

        const response = session.pod
          ? await webconsoleApi.podShell(session.cluster, session.namespace, session.pod, session.container)
          : await webconsoleApi.cloudShell(session.cluster, ctx.auth.user?.AccountId)
        if (cancelled) return
        const id = sessionId(response)
        if (!id) throw new Error('WebConsole 未返回会话 ID')

        const SockJS = socketModule.default as unknown as new (url: string) => SocketLike
        socket = new SockJS(`/webconsole/api/sockjs?${encodeURIComponent(id)}`)
        socket.onopen = () => {
          if (cancelled) return
          setStatus('connected')
          socket?.send(JSON.stringify({ Op: 'bind', SessionID: id }))
        }
        socket.onmessage = (event) => {
          try {
            const payload = record(JSON.parse(event.data))
            if (payload.Op === 'stdout') terminal?.write(String(payload.Data || ''))
            else if (payload.Op === 'toast') terminal?.write(`\r\n\x1b[33m${String(payload.Data || '')}\x1b[0m\r\n`)
          } catch {
            // Ignore transport heartbeat frames.
          }
        }
        socket.onclose = () => {
          if (!cancelled) setStatus('error')
        }
        socket.onerror = () => {
          if (!cancelled) setStatus('error')
        }
        terminal.onData((data) => {
          if (socket?.readyState === 1) socket.send(JSON.stringify({ Op: 'stdin', Data: data }))
        })
      } catch (reason) {
        if (cancelled) return
        setStatus('error')
        setError(userFacingError(reason))
      }
    }

    void connect()
    return () => {
      cancelled = true
      cleanup()
    }
  }, [ctx, generation, session.cluster, session.container, session.namespace, session.pod])

  return (
    <Drawer
      open
      placement="bottom"
      height="min(76vh, 760px)"
      title={
        <Space wrap>
          <TerminalSquare size={16} />
          <span>{session.pod ? '容器终端' : 'Cloud Shell'}</span>
          <Typography.Text type="secondary" className="!text-xs">
            {[session.cluster, session.namespace, session.pod, session.container].filter(Boolean).join(' / ')}
          </Typography.Text>
          <Tag color={status === 'connected' ? 'green' : status === 'error' ? 'red' : 'gold'}>
            {status === 'connected' ? '已连接' : status === 'error' ? '连接失败' : '连接中'}
          </Tag>
        </Space>
      }
      destroyOnHidden
      mask={{ closable: false }}
      onClose={controller.close}
      extra={
        <Space>
          <Button
            size="small"
            icon={<RefreshCw size={13} />}
            onClick={() => {
              setGeneration((value) => value + 1)
            }}
          >
            重新连接
          </Button>
          <Button size="small" onClick={controller.close}>
            关闭
          </Button>
        </Space>
      }
      styles={{ body: { padding: 0 } }}
    >
      <div className="terminal-drawer-body">
        {error ? (
          <div className="p-4">
            <Typography.Text style={{ color: 'var(--color-terminal-danger)' }}>{error}</Typography.Text>
          </div>
        ) : null}
        <div className="terminal-drawer-host" ref={hostRef} />
        <div className="terminal-drawer-footer">
          <span>Ctrl + C 中断命令 · Ctrl + L 清屏</span>
          <span>会话通过 WebConsole 加密连接</span>
        </div>
      </div>
    </Drawer>
  )
}

function CloudShellDrawer({ ctx, controller }: { ctx: Context; controller: ReturnType<typeof createOverlayController<ShellPayload>> }) {
  const scope = useScopeState()
  const overlay = useOverlay(controller)
  if (!overlay.open) return null
  const session = {
    cluster: overlay.payload?.cluster || scope.cluster,
    namespace: overlay.payload?.namespace || scope.namespace,
    pod: overlay.payload?.pod || '',
    container: overlay.payload?.container || '',
  }
  return (
    <CloudShellSession
      key={`${session.cluster}:${session.namespace}:${session.pod}:${session.container}`}
      ctx={ctx}
      controller={controller}
      session={session}
    />
  )
}

export const cloudShellPlugin: Plugin.Object<void> = {
  name: 'kubecube-cloudshell',
  inject: ['ui', 'scope', 'auth', 'actions'],
  apply(ctx: Context) {
    const controller = createOverlayController<ShellPayload>()
    ctx.actions.register('shell', (payload) => {
      controller.open((payload as ShellPayload | undefined) || undefined)
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-shell-action',
      order: 70,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      component: (navProps) => <NavActionItem navProps={navProps} ctx={ctx} action="shell" label="Cloud Shell" icon={TerminalSquare} />,
    })
    ctx.ui.place('floating', {
      id: 'cloudshell-drawer',
      order: 30,
      component: () => <CloudShellDrawer ctx={ctx} controller={controller} />,
    })
  },
}
