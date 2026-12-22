import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Empty, Input, Popconfirm, Select, Space, Tag, Typography, message } from 'antd'
import { Bot, MessageSquarePlus, RefreshCw, SendHorizontal, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  cancelAssistantTurn,
  createAssistantConversation,
  deleteAssistantConversation,
  deleteAssistantRuntime,
  ensureAssistantRuntime,
  getAssistantConversation,
  getAssistantStatus,
  listAssistantConversations,
  restartAssistantRuntime,
  sendAssistantMessage,
  type AssistantUIAction,
} from '@/api/assistant'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { userFacingError } from '../shared'
import './assistant.css'

const TURN_ACTIVE = new Set(['queued', 'running'])

const turnStatusLabel: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  passed: '已完成',
  failed: '失败',
  timeout: '超时',
  cancelled: '已取消',
}

function parseUIActions(raw: string | undefined): Array<{ key: string; action: AssistantUIAction; expiresAt?: number }> {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item, index) => {
      if (!item || typeof item !== 'object') return []
      const record = item as Record<string, unknown>
      const action = record.action
      if (!action || typeof action !== 'object') return []
      const expiresAt = typeof record.expires_at === 'string' ? Date.parse(record.expires_at) : undefined
      return [
        {
          key: typeof record.action_id === 'string' && record.action_id ? record.action_id : `action-${index}`,
          action: {
            action_id: record.action_id as string | undefined,
            action: action as AssistantUIAction['action'],
            expires_at: record.expires_at as string | undefined,
          },
          expiresAt,
        },
      ]
    })
  } catch {
    return []
  }
}

function safeParam(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 253) return null
  if (value.includes('/') || value.includes('..') || /[\s?#]/.test(value)) return null
  return value
}

/** Execute one server-validated assistant UI action against known console routes only. */
function executeAssistantAction(ctx: Context, action: AssistantUIAction, handlers: { openAssistant: () => void }): boolean {
  const payload = action.action
  if (!payload || payload.type !== 'navigate' || typeof payload.route !== 'string') return false
  const route = payload.route
  const params = payload.params && typeof payload.params === 'object' ? payload.params : {}
  if (route === 'assistant') {
    handlers.openAssistant()
    return true
  }
  if (route === 'home') {
    void ctx.router.navigate('/namespace')
    return true
  }
  if (route === 'clusters') {
    void ctx.router.navigate('/platform/cluster/list')
    return true
  }
  if (route === 'resource-groups') {
    const search = new URLSearchParams(ctx.router.search)
    search.set('tab', 'groups')
    void ctx.router.navigate(`/control/agent?${search.toString()}`)
    return true
  }
  if (route === 'resource-group-detail') {
    const cluster = safeParam(params.cluster)
    const namespace = safeParam(params.namespace)
    const name = safeParam(params.name)
    if (!cluster || !namespace || !name) return false
    const search = new URLSearchParams(ctx.router.search)
    search.set('cluster', cluster)
    search.set('namespace', namespace)
    void ctx.router.navigate(
      `/control/agent/resource-groups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}?${search.toString()}`,
    )
    return true
  }
  return false
}

function RuntimeBar({ ctx, assistantOpenHandler }: { ctx: Context; assistantOpenHandler: () => void }) {
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ['assistant', 'status'],
    queryFn: ({ signal }) => getAssistantStatus(signal),
    refetchInterval: (query) => (query.state.data?.state === 'preparing' ? 2000 : false),
  })
  const ensure = useMutation({
    mutationFn: ensureAssistantRuntime,
    onSuccess: () => {
      void message.success('助手运行时已就绪')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'status'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const restart = useMutation({
    mutationFn: restartAssistantRuntime,
    onSuccess: () => {
      void message.success('助手运行时已重建')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'status'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const remove = useMutation({
    mutationFn: deleteAssistantRuntime,
    onSuccess: () => {
      void message.success('助手运行时已停止')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'status'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!status.data || autoStarted.current) return
    if (!status.data.runtime && status.data.state === 'stopped') {
      autoStarted.current = true
      ensure.mutate()
    }
  }, [ensure, status.data])
  const state = status.data?.state ?? 'stopped'
  const tone = state === 'ready' ? 'success' : state === 'failed' ? 'error' : 'default'
  void ctx
  void assistantOpenHandler
  return (
    <div className="assistant-runtime-bar" data-testid="assistant-runtime-bar">
      <Space size={6} wrap>
        <Tag color={tone}>
          {state === 'ready' ? '运行时已就绪' : state === 'preparing' ? '运行时准备中' : state === 'failed' ? '运行时失败' : '运行时未启动'}
        </Tag>
        {state !== 'ready' ? (
          <Button size="small" type="primary" loading={ensure.isPending} onClick={() => ensure.mutate()}>
            准备运行时
          </Button>
        ) : (
          <Popconfirm title="重启助手运行时？" description="进行中的任务会中断，会话记录会保留。" onConfirm={() => restart.mutate()}>
            <Button size="small" icon={<RefreshCw size={12} />} loading={restart.isPending}>
              重启
            </Button>
          </Popconfirm>
        )}
        {state !== 'stopped' ? (
          <Popconfirm title="停止助手运行时？" description="会话记录会保留，下次发送消息时会重新准备。" onConfirm={() => remove.mutate()}>
            <Button size="small" danger loading={remove.isPending}>
              停止
            </Button>
          </Popconfirm>
        ) : null}
      </Space>
      {status.data?.runtime?.failure_reason || status.error ? (
        <Typography.Text type="danger" className="assistant-runtime-error">
          {status.data?.runtime?.failure_reason || userFacingError(status.error)}
        </Typography.Text>
      ) : null}
    </div>
  )
}

function AssistantContent({ ctx }: { ctx: Context }) {
  const queryClient = useQueryClient()
  const scope = useScopeState()
  const auth = useAuthState()
  const [conversationId, setConversationId] = useState('')
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState('')
  const handledActions = useRef(new Set<string>())

  const openAssistant = () => window.dispatchEvent(new CustomEvent('kubecube:assistant-open'))

  const conversations = useQuery({
    queryKey: ['assistant', 'conversations'],
    queryFn: ({ signal }) => listAssistantConversations(signal),
  })

  const detail = useQuery({
    queryKey: ['assistant', 'conversation', conversationId],
    queryFn: ({ signal }) => getAssistantConversation(conversationId, signal),
    enabled: Boolean(conversationId),
    refetchInterval: (query) => {
      const turns = query.state.data?.turns ?? []
      return turns.some((turn) => TURN_ACTIVE.has(turn.status)) ? 1200 : false
    },
  })
  const status = useQuery({
    queryKey: ['assistant', 'status'],
    queryFn: ({ signal }) => getAssistantStatus(signal),
    refetchInterval: (query) => (query.state.data?.state === 'preparing' ? 2000 : false),
  })
  const runtimeReady = Boolean(status.data?.ready)

  useEffect(() => {
    if (!detail.data || !conversationId) return
    for (const turn of detail.data.turns) {
      for (const entry of parseUIActions(turn.ui_actions)) {
        const dedupeKey = `${turn.id}:${entry.key}`
        if (handledActions.current.has(dedupeKey)) continue
        if (entry.expiresAt !== undefined && Number.isFinite(entry.expiresAt) && Date.now() > entry.expiresAt) continue
        handledActions.current.add(dedupeKey)
        executeAssistantAction(ctx, entry.action, { openAssistant })
      }
    }
  }, [ctx, conversationId, detail.data])

  const send = useMutation({
    mutationFn: async (text: string) => {
      let id = conversationId
      if (!id) {
        const created = await createAssistantConversation(text.slice(0, 60))
        id = created.id
        setConversationId(id)
      }
      const context = ctx.assistantContext.collect()
      return sendAssistantMessage(id, { prompt: text, context })
    },
    onSuccess: (_, text) => {
      setPrompt('')
      setError('')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'conversations'] })
      if (conversationId) void queryClient.invalidateQueries({ queryKey: ['assistant', 'conversation', conversationId] })
      void text
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const newConversation = useMutation({
    mutationFn: () => createAssistantConversation(),
    onSuccess: (created) => {
      handledActions.current.clear()
      setConversationId(created.id)
      setError('')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'conversations'] })
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const removeConversation = useMutation({
    mutationFn: (id: string) => deleteAssistantConversation(id),
    onSuccess: () => {
      handledActions.current.clear()
      setConversationId('')
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'conversations'] })
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const cancelTurn = useMutation({
    mutationFn: (turnId: string) => cancelAssistantTurn(conversationId, turnId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['assistant', 'conversation', conversationId] }),
    onError: (err) => setError(userFacingError(err)),
  })

  const turns = detail.data?.turns ?? []
  const sending = send.isPending || turns.some((turn) => TURN_ACTIVE.has(turn.status))

  return (
    <div className="assistant-panel" data-testid="kubecube-assistant">
      <Typography.Text type="secondary" className="assistant-context-hint">
        当前用户 {auth.user?.AccountId || '—'} · 页面 {scope.cluster || '未选择集群'}
        {scope.namespace ? ` / ${scope.namespace}` : ''}
      </Typography.Text>
      <RuntimeBar ctx={ctx} assistantOpenHandler={openAssistant} />
      <div className="assistant-conversation-bar">
        <Select
          aria-label="助手会话"
          placeholder="选择会话或直接输入"
          allowClear
          value={conversationId || undefined}
          options={(conversations.data ?? []).map((item) => ({ label: item.title || item.id, value: item.id }))}
          onChange={(value) => {
            setConversationId(value || '')
            setError('')
          }}
        />
        <Button icon={<MessageSquarePlus size={14} />} loading={newConversation.isPending} onClick={() => newConversation.mutate()}>
          新会话
        </Button>
        {conversationId ? (
          <Popconfirm
            title="删除当前会话？"
            description="会话记录与消息将不可恢复。"
            onConfirm={() => removeConversation.mutate(conversationId)}
          >
            <Button danger icon={<Trash2 size={14} />} aria-label="删除会话" />
          </Popconfirm>
        ) : null}
      </div>
      {error ? <Alert type="error" showIcon title="操作失败" description={error} closable onClose={() => setError('')} /> : null}
      {!runtimeReady ? (
        <Typography.Text type="secondary" className="assistant-context-hint">
          {status.data?.state === 'preparing' ? '助手运行时正在准备，就绪后即可发送消息。' : '助手运行时尚未就绪，请先准备运行时。'}
        </Typography.Text>
      ) : null}
      <div className="assistant-turns" role="log" aria-live="polite">
        {detail.isLoading && conversationId ? (
          <Typography.Text type="secondary">正在加载会话…</Typography.Text>
        ) : turns.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="描述你想查询或操作的 KubeCube 资源，助手会结合当前页面上下文回答。" />
        ) : (
          turns.map((turn) => (
            <article className="assistant-turn" key={turn.id} data-testid={`assistant-turn-${turn.id}`}>
              <div className="assistant-turn-prompt">{turn.prompt}</div>
              <div className="assistant-turn-status">
                <Tag>{turnStatusLabel[turn.status] || turn.status}</Tag>
                {TURN_ACTIVE.has(turn.status) ? (
                  <Button
                    size="small"
                    icon={<Square size={11} />}
                    loading={cancelTurn.isPending}
                    onClick={() => cancelTurn.mutate(turn.id)}
                  >
                    取消
                  </Button>
                ) : null}
              </div>
              {turn.output ? <pre className="assistant-turn-output">{turn.output}</pre> : null}
            </article>
          ))
        )}
      </div>
      <div className="assistant-composer">
        <Input.TextArea
          aria-label="助手消息"
          placeholder="例如：列出当前集群的资源组，或打开在线商城的资源组"
          value={prompt}
          autoSize={{ minRows: 2, maxRows: 6 }}
          maxLength={8000}
          onChange={(event) => setPrompt(event.target.value)}
          onPressEnter={(event) => {
            if (event.shiftKey) return
            event.preventDefault()
            if (prompt.trim() && !sending && runtimeReady) send.mutate(prompt.trim())
          }}
        />
        <Button
          type="primary"
          icon={<SendHorizontal size={14} />}
          loading={sending}
          disabled={!prompt.trim() || sending || !runtimeReady}
          onClick={() => send.mutate(prompt.trim())}
        >
          发送
        </Button>
      </div>
    </div>
  )
}

export function AssistantLauncher({ ctx }: { ctx: Context }) {
  const [open, setOpen] = useState(false)
  const auth = useAuthState()

  useEffect(() => {
    const openAssistant = () => setOpen(true)
    window.addEventListener('kubecube:assistant-open', openAssistant)
    return () => window.removeEventListener('kubecube:assistant-open', openAssistant)
  }, [])

  if (!auth.user) return null
  return (
    <>
      <Button
        className="assistant-launcher"
        type="primary"
        shape="round"
        icon={<Bot size={16} />}
        aria-label="KubeCube 助手"
        onClick={() => setOpen(true)}
      >
        KubeCube 助手
      </Button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="KubeCube 助手"
        width={520}
        destroyOnHidden={false}
        styles={{ body: { padding: 0 } }}
      >
        {open ? <AssistantContent ctx={ctx} /> : null}
      </Drawer>
    </>
  )
}
