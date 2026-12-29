import { msg, useMessage } from '@/shell/i18n/messages'
import { stageDraft } from '@/domain/console-draft'
import { ToolArgumentsDialog } from './ToolArgumentsDialog'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Button, Collapse, Drawer, Input, Modal, Space, Typography } from 'antd'
import { ArrowRight, Bot, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  assistantTarget,
  confirmationOf,
  describeToolOutcome,
  formatToolOutcomeDetail,
  toolLabel,
  toolNeedsConfirmation,
} from '../domain/assistant'
import type { PlatformMcpClient } from '../domain/client'
import type {
  AssistantRuntimeLike,
  AssistantRuntimeStatus,
  AssistantSession,
  AssistantSessionHandlers,
  AssistantToolReply,
  AssistantToolRequest,
} from '../domain/runtime'
import type { PlatformMcpPageContext, PlatformMcpTool, PlatformMcpToolResult } from '../domain/types'

interface AssistantMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  tone?: 'info' | 'success' | 'error'
  detail?: string
  path?: string
  filters?: string
  prefill?: Record<string, unknown>
}

const quickPrompts = ['查看集群', '查看租户', '查看项目', '查看命名空间', '查看资源组', '查看资源会话', '查看权限申请']

const welcome: AssistantMessage = {
  id: 'platform-assistant-welcome',
  role: 'assistant',
  tone: 'info',
  get text() {
    return msg(
      '我是 KubeCube 平台助手。我会按当前登录用户的平台 RBAC 查询平台对象，需要写入时先请你确认，返回页面信息时会打开对应页面。也可以从下方“可用平台工具”直接选择工具。',
    )
  },
}

let messageSequence = 0
function nextMessageId(): string {
  messageSequence += 1
  return `platform-assistant-${Date.now().toString(36)}-${messageSequence}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function mcpErrorResult(text: string): PlatformMcpToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

function bubbleTone(tone: AssistantMessage['tone']): string {
  if (tone === 'error') return 'border-danger-border bg-danger-soft text-ink'
  if (tone === 'success') return 'border-online-border bg-online-soft text-ink'
  return 'border-line-soft bg-lane text-ink'
}

export function PlatformAssistant({
  ctx,
  client,
  runtime,
  pageContext,
}: {
  ctx: Context
  client: PlatformMcpClient
  runtime: AssistantRuntimeLike
  pageContext?: () => PlatformMcpPageContext
}) {
  const msg = useMessage()

  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<AssistantMessage[]>([welcome])
  const [input, setInput] = useState('')
  const [selectedTool, setSelectedTool] = useState<PlatformMcpTool>()
  const [sending, setSending] = useState(false)
  const [tools, setTools] = useState<PlatformMcpTool[]>([])
  const [toolsLoading, setToolsLoading] = useState(false)
  const [toolsError, setToolsError] = useState<string | null>(null)
  const [toolRevision, setToolRevision] = useState(0)
  const [runtimeStatus, setRuntimeStatus] = useState<AssistantRuntimeStatus | null>(null)
  const [runtimeError, setRuntimeError] = useState<string | null>(null)

  const sessionRef = useRef<AssistantSession | null>(null)
  const openRef = useRef(false)
  const epochRef = useRef(0)
  const toolsRef = useRef<PlatformMcpTool[]>([])
  const modalRef = useRef<ReturnType<typeof Modal.confirm> | null>(null)
  const confirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  useEffect(() => {
    toolsRef.current = tools
  }, [tools])

  const isCurrent = (epoch: number) => openRef.current && epochRef.current === epoch

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void runtime
      .status()
      .then((status) => {
        if (!cancelled) setRuntimeStatus(status)
      })
      .catch((error) => {
        if (!cancelled) setRuntimeError(errorMessage(error))
      })
    return () => {
      cancelled = true
    }
  }, [open, runtime])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void client
      .initialize()
      .then(() => client.listTools())
      .then((items) => {
        if (!cancelled) setTools(items)
      })
      .catch((error) => {
        if (!cancelled) setToolsError(errorMessage(error))
      })
      .finally(() => {
        if (!cancelled) setToolsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, client, toolRevision])

  useEffect(
    () => () => {
      openRef.current = false
      epochRef.current += 1
      confirmResolveRef.current?.(false)
      confirmResolveRef.current = null
      modalRef.current?.destroy()
      modalRef.current = null
      sessionRef.current?.close()
      sessionRef.current = null
    },
    [],
  )

  const append = (message: Omit<AssistantMessage, 'id'>) => {
    setMessages((current) => [...current, { ...message, id: nextMessageId() }])
  }

  const closeSession = () => {
    sessionRef.current?.close()
    sessionRef.current = null
  }

  const dismissConfirmation = () => {
    modalRef.current?.destroy()
    modalRef.current = null
    const resolve = confirmResolveRef.current
    confirmResolveRef.current = null
    resolve?.(false)
  }

  const confirmTool = (tool: PlatformMcpTool, args: Record<string, unknown>) => {
    return new Promise<boolean>((resolve) => {
      modalRef.current?.destroy()
      confirmResolveRef.current?.(false)
      const finish = (approved: boolean) => {
        confirmResolveRef.current = null
        modalRef.current = null
        resolve(approved)
      }
      confirmResolveRef.current = finish
      modalRef.current = Modal.confirm({
        title: msg('确认执行平台操作'),
        content: (
          <div className="grid gap-2">
            <Typography.Text>{msg('工具：{{0}}（{{1}}）', toolLabel(tool, tool.name), tool.name)}</Typography.Text>
            {tool.description ? <Typography.Text type="secondary">{tool.description}</Typography.Text> : null}
            <Typography.Text>{msg('参数')}</Typography.Text>
            <pre className="max-h-[180px] overflow-auto rounded-sm bg-lane p-2 font-mono text-xs">{JSON.stringify(args, null, 2)}</pre>
            <Typography.Text type="secondary">
              {msg('该工具没有声明为只读；平台仍会按当前用户的实时 RBAC 进行授权。确认后才会调用。')}
            </Typography.Text>
          </div>
        ),
        okText: msg('确认执行'),
        cancelText: msg('取消'),
        okButtonProps: { danger: true },
        onOk: () => finish(true),
        onCancel: () => finish(false),
      })
    })
  }

  const stopForRejection = (toolName: string, epoch: number) => {
    if (!isCurrent(epoch)) return
    closeSession()
    append({ role: 'assistant', text: msg('已取消调用 {{0}}，助手连接已断开。', toolName), tone: 'info' })
    setSending(false)
  }

  const executeTool = async (
    tool: PlatformMcpTool,
    args: Record<string, unknown>,
    epoch: number,
  ): Promise<{ result: PlatformMcpToolResult; isError: boolean }> => {
    const account = ctx.auth?.user?.AccountId
    try {
      const { result, outcome } = await client.callToolWithResult(tool.name, args)
      if (!isCurrent(epoch) || account !== ctx.auth?.user?.AccountId) {
        return { result, isError: !outcome.ok }
      }
      const summary = describeToolOutcome(outcome)
      const confirmation = outcome.ok ? confirmationOf(outcome.result) : null
      let navigationText = ''
      let opened = false
      // A prepare_* tool answers the form to open instead of performing the
      // write. The navigation metadata normally carries that path; when only the
      // structured confirmation is present, open its consolePath explicitly.
      const target = assistantTarget(outcome.navigation, confirmation)
      const prefill = outcome.navigation?.prefill ?? confirmation?.prefill
      if (outcome.ok && target) {
        opened = await ctx.router.navigate(target.path)
        if (!isCurrent(epoch)) return { result, isError: !outcome.ok }
        if (opened && account && account === ctx.auth?.user?.AccountId && (prefill || confirmation))
          stageDraft(account, target.path, confirmation?.action || tool.name, prefill || {})
        navigationText = opened
          ? target.label
            ? msg('已自动打开「{{0}}」。', target.label)
            : msg('已自动打开 {{0}}。', target.path)
          : msg('页面跳转未完成：{{0}}（可能有未保存的修改）。', target.path)
      }
      append({
        role: 'assistant',
        text: [
          !outcome.ok ? msg('当前账号 {{0}} · 平台 RBAC 实时校验', ctx.auth?.user?.AccountId || msg('未识别')) : '',
          args.cluster ? msg('查询集群 · {{0}}', String(args.cluster)) : '',
          summary,
          navigationText,
          confirmation ? (opened ? msg('表单入口已打开，待补全和人工提交。') : msg('草稿待核对，尚未提交。')) : '',
        ]
          .filter(Boolean)
          .join(' '),
        path: target?.path,
        prefill,
        filters: /permission|audit/.test(tool.name) ? JSON.stringify(args) : undefined,
        tone: outcome.ok ? (target || confirmation ? 'success' : 'info') : 'error',
        detail: formatToolOutcomeDetail(outcome),
      })
      return { result, isError: !outcome.ok }
    } catch (error) {
      const text = msg('平台 MCP 调用失败：{{0}}', errorMessage(error))
      if (isCurrent(epoch)) append({ role: 'assistant', text, tone: 'error' })
      return { result: mcpErrorResult(text), isError: true }
    }
  }

  const handleServerTool = async (call: AssistantToolRequest, reply: AssistantToolReply, epoch: number) => {
    if (!isCurrent(epoch)) return
    const tool = toolsRef.current.find((item) => item.name === call.name)
    if (!tool) {
      const text = msg('当前平台没有提供工具 {{0}}。', call.name)
      append({ role: 'assistant', text, tone: 'error' })
      reply(mcpErrorResult(text), true)
      return
    }
    if (toolNeedsConfirmation(tool)) {
      append({ role: 'assistant', text: msg('待确认 · {{0}}（{{1}}）', toolLabel(tool, call.name), call.name) })
      const approved = await confirmTool(tool, call.arguments)
      if (!isCurrent(epoch)) return
      if (!approved) {
        stopForRejection(tool.name, epoch)
        return
      }
    }
    const executed = await executeTool(tool, call.arguments, epoch)
    if (!isCurrent(epoch)) return
    reply(executed.result, executed.isError)
  }

  const sendMessage = (raw: string) => {
    const text = raw.trim()
    if (!text || sending || toolsLoading || !tools.length) return
    setMessages((current) => [...current, { id: nextMessageId(), role: 'user', text }])
    setSending(true)
    const epoch = epochRef.current
    let session = sessionRef.current
    if (!session) {
      const handlers: AssistantSessionHandlers = {
        onTool: (call, reply) => {
          void handleServerTool(call, reply, epoch)
        },
        onMessage: (message) => {
          if (isCurrent(epoch) && message) append({ role: 'assistant', text: message, tone: 'info' })
        },
        onDone: () => {
          if (isCurrent(epoch)) setSending(false)
        },
        onError: (message) => {
          if (!isCurrent(epoch)) return
          append({ role: 'assistant', text: message, tone: 'error' })
          setSending(false)
        },
        onClose: () => {
          if (isCurrent(epoch)) setSending(false)
        },
      }
      session = runtime.connect(handlers)
      sessionRef.current = session
    }
    session.sendPrompt(text, pageContext?.() ?? {}, tools)
  }

  const runSelectedTool = async (tool: PlatformMcpTool, args: Record<string, unknown>) => {
    if (sending) return
    const epoch = epochRef.current
    setSending(true)
    try {
      if (toolNeedsConfirmation(tool)) {
        append({ role: 'assistant', text: msg('待确认 · {{0}}（{{1}}）', toolLabel(tool, tool.name), tool.name) })
        const approved = await confirmTool(tool, args)
        if (!isCurrent(epoch)) return
        if (!approved) {
          stopForRejection(tool.name, epoch)
          return
        }
      }
      await executeTool(tool, args, epoch)
    } finally {
      if (isCurrent(epoch)) setSending(false)
    }
  }

  const closeDrawer = () => {
    openRef.current = false
    epochRef.current += 1
    dismissConfirmation()
    closeSession()
    setOpen(false)
    setMessages([welcome])
    setInput('')
    setSelectedTool(undefined)
    setSending(false)
    setTools([])
    setToolsError(null)
    setToolsLoading(false)
    setRuntimeStatus(null)
    setRuntimeError(null)
  }

  const refreshTools = () => {
    setToolsError(null)
    setToolsLoading(true)
    setToolRevision((value) => value + 1)
  }

  return (
    <>
      <Button
        type="primary"
        shape="circle"
        size="large"
        icon={<Bot size={18} />}
        aria-label={msg('打开 KubeCube 助手')}
        title={msg('KubeCube 助手')}
        className={open ? '!hidden' : 'shadow-card'}
        onClick={() => {
          if (open) return
          openRef.current = true
          epochRef.current += 1
          setToolsError(null)
          setToolsLoading(true)
          setOpen(true)
        }}
        data-test="platform-assistant-launcher"
      />
      <Drawer
        open={open}
        onClose={closeDrawer}
        title={
          <Space>
            <Bot size={16} />
            {msg('KubeCube 助手')}
          </Space>
        }
        size="min(520px, 100vw)"
        extra={
          <Button size="small" icon={<RefreshCw size={13} />} loading={toolsLoading} onClick={refreshTools}>
            {msg('刷新工具')}
          </Button>
        }
      >
        <div className="grid min-w-0 gap-3" data-test="platform-assistant">
          <Alert
            type="info"
            showIcon
            title={msg('平台 MCP')}
            description={msg('助手使用当前登录用户的平台 RBAC，只调用工具目录中的平台工具，写入操作会先请求确认。')}
          />
          <div data-test="platform-assistant-runtime">
            <Alert
              type={runtimeStatus?.mode === 'llm' ? 'success' : 'warning'}
              showIcon
              title={runtimeStatus?.mode === 'llm' ? msg('助手已接入平台模型') : msg('小助手运行时或模型不可用，请联系平台管理员。')}
              description={
                runtimeStatus?.mode === 'llm'
                  ? msg(
                      '模型由平台统一配置（{{0}}{{1}}）；模型只看到平台工具目录与页面上下文，不会收到任何凭据。',
                      runtimeStatus.provider || msg('平台模型'),
                      runtimeStatus.model ? ` / ${runtimeStatus.model}` : '',
                    )
                  : runtimeError
                    ? msg('助手状态获取失败：{{0}}。手工平台操作不受影响。', runtimeError)
                    : msg('助手连接后将由平台决定是否可用；工具目录与手工平台操作不受影响。')
              }
            />
          </div>
          {toolsLoading ? <Typography.Text role="status">{msg('正在加载平台工具…')}</Typography.Text> : null}
          {toolsError ? (
            <Alert
              type="warning"
              showIcon
              title={msg('平台工具加载失败')}
              description={toolsError}
              action={
                <Button size="small" onClick={refreshTools}>
                  {msg('重试')}
                </Button>
              }
            />
          ) : null}

          <div
            className="flex max-h-[46vh] min-h-[160px] flex-col gap-2 overflow-y-auto rounded-md border border-line-soft bg-page p-3"
            role="log"
            aria-live="polite"
            data-test="platform-assistant-messages"
          >
            {messages.map((message) =>
              message.role === 'user' ? (
                <div key={message.id} className="ml-auto max-w-[88%] rounded-md bg-brand px-3 py-2 text-sm text-brand-fg">
                  {message.text}
                </div>
              ) : (
                <div key={message.id} className="grid max-w-[94%] gap-1.5">
                  <div className={`rounded-md border px-3 py-2 text-sm ${bubbleTone(message.tone)}`}>{message.text}</div>
                  {message.path ? (
                    <Space wrap>
                      <Button size="small" onClick={() => void ctx.router.navigate(message.path!)}>
                        {msg('打开目标页')}
                      </Button>
                      <Typography.Text copyable>{message.path}</Typography.Text>
                    </Space>
                  ) : null}
                  {message.prefill ? (
                    <div>
                      {msg('待确认草稿 · 其余字段请在表单中填写')}
                      <Typography.Paragraph copyable>{JSON.stringify(message.prefill)}</Typography.Paragraph>
                    </div>
                  ) : null}
                  {message.filters ? (
                    <Typography.Text copyable>
                      {msg('筛选条件')} {message.filters}
                    </Typography.Text>
                  ) : null}
                  {message.detail ? (
                    <details className="rounded-md border border-line-soft bg-surface p-2">
                      <summary className="cursor-pointer text-xs text-ink-weak">{msg('查看工具返回')}</summary>
                      <pre className="mt-2 max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-ink-weak">
                        {message.detail}
                      </pre>
                    </details>
                  ) : null}
                </div>
              ),
            )}
          </div>

          <Space wrap>
            {quickPrompts.map((prompt) => (
              <Button
                key={prompt}
                size="small"
                disabled={sending || toolsLoading || !tools.length}
                onClick={() => sendMessage(msg(prompt))}
              >
                {msg(prompt)}
              </Button>
            ))}
          </Space>

          <div className="grid gap-2">
            <Input.TextArea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={msg('输入平台操作或问题，例如：查看集群')}
              autoSize={{ minRows: 2, maxRows: 4 }}
              aria-label={msg('平台助手输入')}
              onPressEnter={(event) => {
                if (!event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (!sending && !toolsLoading && tools.length && input.trim()) {
                    const text = input
                    setInput('')
                    sendMessage(text)
                  }
                }
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Typography.Text type="secondary">{msg('Enter 发送，Shift+回车换行；也可以从工具目录直接选择工具。')}</Typography.Text>
              <Button
                type="primary"
                icon={<ArrowRight size={14} />}
                loading={sending}
                disabled={!input.trim() || sending || toolsLoading || !tools.length}
                onClick={() => {
                  if (sending || toolsLoading || !tools.length || !input.trim()) return
                  const text = input
                  setInput('')
                  sendMessage(text)
                }}
              >
                {msg('发送')}
              </Button>
            </div>
          </div>

          {selectedTool ? (
            <ToolArgumentsDialog
              tool={selectedTool}
              onClose={() => setSelectedTool(undefined)}
              onSubmit={(args) => {
                const tool = selectedTool
                setSelectedTool(undefined)
                void runSelectedTool(tool, args)
              }}
            />
          ) : null}
          <Collapse
            size="small"
            items={[
              {
                key: 'tools',
                label: msg('可用平台工具（{{0}}）', tools.length),
                children: toolsLoading ? (
                  msg('正在加载平台工具…')
                ) : tools.length ? (
                  <Space wrap>
                    {tools.map((tool) => (
                      <Button key={tool.name} size="small" disabled={sending || toolsLoading} onClick={() => setSelectedTool(tool)}>
                        {toolLabel(tool, tool.name)}
                      </Button>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">{toolsLoading ? msg('正在加载平台工具…') : msg('暂无可用工具')}</Typography.Text>
                ),
              },
            ]}
          />
        </div>
      </Drawer>
    </>
  )
}
