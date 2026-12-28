import { msg as sessionMessage, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Button, Drawer, Space, Typography } from 'antd'
import { RefreshCw, TerminalSquare } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { webconsoleApi } from '@/api/observability'
import { useScopeState } from '@/shell/scope-service'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { fontFamily, terminalTheme } from '@/shell/token-values.ts'
import { createOverlayController, NavActionItem, record, useOverlay, userFacingError } from '../shared'
import {
  SHELL_RETRIES,
  SHELL_HEARTBEAT_MS,
  SHELL_RETRY_DELAY_MS,
  SHELL_STATUS_LABEL,
  shellDisconnectedNotice,
  shellExitFrame,
  shellHeartbeatFrame,
  shellRetry,
  statusAfterReconnect,
  type ShellStatus,
} from './reconnect'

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

type Status = ShellStatus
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
  const msg = useMessage()

  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>('connecting')
  // Set when the drawer is closed on purpose, so the socket's close handler
  // does not schedule a reconnect for a session nobody is watching.
  const closingRef = useRef(false)
  const retriesRef = useRef(0)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let cancelled = false
    let terminal: TerminalInstance | undefined
    let fitAddon: FitAddonInstance | undefined
    let socket: SocketLike | undefined
    let resizeObserver: ResizeObserver | undefined
    let heartbeat: ReturnType<typeof setInterval> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let retries = retriesRef.current
    const cleanup = () => {
      clearInterval(heartbeat)
      heartbeat = undefined
      clearTimeout(retryTimer)
      retryTimer = undefined
      resizeObserver?.disconnect()
      resizeObserver = undefined
      if (socket) {
        const current = socket
        socket = undefined
        try {
          if (current.readyState === 1) current.send(shellExitFrame())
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
      closingRef.current = false
      setStatus('connecting')
      setError('')
      try {
        if (!session.cluster) throw new Error(sessionMessage('请先选择集群'))
        const [xterm, fitModule, socketModule] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
          import('sockjs-client'),
          import('@xterm/xterm/css/xterm.css'),
        ])
        if (cancelled) return
        const container = hostRef.current
        if (!container) throw new Error(sessionMessage('终端容器尚未就绪'))
        terminal = new xterm.Terminal({
          cursorBlink: true,
          fontSize: 13,
          lineHeight: 1.45,
          fontFamily: fontFamily('font-num'),
          // One terminal palette for the console: resolved from the terminal
          // roles because xterm's colour parser cannot read a CSS variable.
          theme: terminalTheme(),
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
        if (!id) throw new Error(sessionMessage('WebConsole 未返回会话 ID'))

        const SockJS = socketModule.default as unknown as new (url: string) => SocketLike
        socket = new SockJS(`/webconsole/api/sockjs?${encodeURIComponent(id)}`)
        socket.onopen = () => {
          if (cancelled) return
          retries = 0
          retriesRef.current = 0
          setStatus('connected')
          socket?.send(JSON.stringify({ Op: 'bind', SessionID: id }))
          clearInterval(heartbeat)
          // The gateway expires an idle session; the console kept it alive.
          heartbeat = setInterval(() => {
            if (socket?.readyState === 1) socket.send(shellHeartbeatFrame())
          }, SHELL_HEARTBEAT_MS)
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
          if (cancelled) return
          clearInterval(heartbeat)
          const decision = shellRetry(closingRef.current, retries)
          setStatus(decision.status)
          if (decision.action === 'retry') {
            retries = decision.attempt
            retriesRef.current = retries
            setAttempt(retries)
            retryTimer = setTimeout(() => {
              if (cancelled) return
              setStatus(statusAfterReconnect())
              setGeneration((value) => value + 1)
            }, SHELL_RETRY_DELAY_MS)
            return
          }
          if (decision.status === 'error') terminal?.writeln(shellDisconnectedNotice())
        }
        socket.onerror = () => {
          if (cancelled) return
          setStatus(shellRetry(closingRef.current, retries).status)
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
          <span>{session.pod ? msg('容器终端') : 'Cloud Shell'}</span>
          <Typography.Text type="secondary" className="!text-xs">
            {[session.cluster, session.namespace, session.pod, session.container].filter(Boolean).join(' / ')}
          </Typography.Text>
          <StatusBadge tone={status === 'connected' ? 'success' : status === 'error' ? 'danger' : 'warning'}>
            {SHELL_STATUS_LABEL[status]}
          </StatusBadge>
        </Space>
      }
      destroyOnHidden
      mask={{ closable: false }}
      onClose={() => {
        closingRef.current = true
        controller.close()
      }}
      extra={
        <Space>
          <Button
            size="small"
            icon={<RefreshCw size={13} />}
            onClick={() => {
              retriesRef.current = 0
              setAttempt(0)
              setGeneration((value) => value + 1)
            }}
          >
            {msg('重新连接')}
          </Button>
          <Button
            size="small"
            onClick={() => {
              closingRef.current = true
              controller.close()
            }}
          >
            {msg('关闭')}
          </Button>
        </Space>
      }
      styles={{ body: { padding: 0 } }}
    >
      <div className="terminal-drawer-body">
        {error ? (
          <div className="p-4">
            <Typography.Text className="text-terminal-danger">{error}</Typography.Text>
          </div>
        ) : null}
        <div className="terminal-drawer-host" ref={hostRef} />
        <div className="terminal-drawer-footer">
          <span>{msg('Ctrl + C 中断命令 · Ctrl + L 清屏')}</span>
          <span>
            {attempt ? msg('自动重连') + ' ' + attempt + '/' + SHELL_RETRIES + ' · ' : ''}
            {msg('关闭或断线后原命令结果未知，请先核对任务状态再执行。')}
          </span>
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
