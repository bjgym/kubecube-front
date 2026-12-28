import { msg } from '@/shell/i18n/messages'
import { planPlatformAssistant, type AssistantHistoryMessage, type AssistantIntent, type PlatformAssistantPlanner } from './assistant'
import { createPlatformMcpTransport, type PlatformMcpTransport } from './transport'
import type { PlatformMcpPageContext, PlatformMcpTool } from './types'

const base = '/api/v1/agentenv/v1/assistant'

/**
 * The user-level assistant runtime behind the console planner.
 *
 * It only plans: the runtime returns tool intents and this plugin still owns
 * confirmation, navigation and the platform MCP credential. The console JWT
 * rides in the HttpOnly cookie (same origin), exactly like the platform MCP
 * call; no `Authorization` header is set here, and no model prompt carries a
 * credential.
 *
 * The runtime needs no agent environment and no resource session. With no LLM
 * provider configured it answers `mode: "manual"` and the deterministic local
 * planner keeps working, so manual platform management never depends on a
 * model.
 */
export interface AssistantRuntimeStatus {
  available: boolean
  mode: 'llm' | 'manual'
  planner: string
  provider?: string
  model?: string
  endpoint: string
  resourceSession: boolean
  credentialToModel: boolean
  humanConfirmation: boolean
}

export interface AssistantPlanResponse {
  mode: 'llm' | 'manual'
  planner: string
  text?: string
  intents: AssistantIntent[]
  note?: string
}

export interface AssistantPlanInput {
  message: string
  history?: AssistantHistoryMessage[]
  tools?: PlatformMcpTool[]
  pageContext?: PlatformMcpPageContext
}

/** The small surface the drawer needs, so a test can stand in for the runtime. */
export interface AssistantRuntimeLike {
  status(signal?: AbortSignal): Promise<AssistantRuntimeStatus>
  plan(input: AssistantPlanInput, signal?: AbortSignal): Promise<AssistantPlanResponse>
}

export class AssistantRuntime implements AssistantRuntimeLike {
  private readonly transport: PlatformMcpTransport

  constructor(transport: PlatformMcpTransport = createPlatformMcpTransport()) {
    this.transport = transport
  }

  async status(signal?: AbortSignal): Promise<AssistantRuntimeStatus> {
    const answer = await this.transport<AssistantRuntimeStatus>({ url: base, method: 'GET', signal })
    return {
      available: answer?.available === true,
      mode: answer?.mode === 'llm' ? 'llm' : 'manual',
      planner: typeof answer?.planner === 'string' ? answer.planner : '',
      ...(typeof answer?.provider === 'string' && answer.provider ? { provider: answer.provider } : {}),
      ...(typeof answer?.model === 'string' && answer.model ? { model: answer.model } : {}),
      endpoint: typeof answer?.endpoint === 'string' ? answer.endpoint : '',
      resourceSession: answer?.resourceSession === true,
      credentialToModel: answer?.credentialToModel === true,
      humanConfirmation: answer?.humanConfirmation === true,
    }
  }

  async plan(input: AssistantPlanInput, signal?: AbortSignal): Promise<AssistantPlanResponse> {
    const answer = await this.transport<AssistantPlanResponse>({
      url: `${base}/plan`,
      method: 'POST',
      signal,
      data: {
        message: input.message,
        history: (input.history ?? []).map((turn) => ({ role: turn.role, text: turn.text })),
        tools: (input.tools ?? []).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
        pageContext: input.pageContext && {
          ...input.pageContext,
          route: input.pageContext.route?.split(/[?#]/, 1)[0],
        },
      },
    })
    return {
      mode: answer?.mode === 'llm' ? 'llm' : 'manual',
      planner: typeof answer?.planner === 'string' ? answer.planner : '',
      ...(typeof answer?.text === 'string' && answer.text ? { text: answer.text } : {}),
      ...(typeof answer?.note === 'string' && answer.note ? { note: answer.note } : {}),
      intents: Array.isArray(answer?.intents) ? answer.intents : [],
    }
  }
}

/**
 * Replaces the deterministic planner at the `PlatformAssistant` seam with the
 * real runtime, keeping a local fallback.
 *
 * A runtime answer is narrowed twice before it reaches the shell: an intent
 * must name a tool the console actually discovered, and the model can never
 * widen that catalogue. If the runtime is unavailable or refuses, the
 * deterministic plan answers instead, so the assistant degrades to manual mode
 * instead of going dark.
 */
export function createAssistantPlanner(options: {
  runtime: AssistantRuntimeLike
  pageContext?: () => PlatformMcpPageContext
  fallback?: PlatformAssistantPlanner
}): PlatformAssistantPlanner {
  const fallback = options.fallback ?? planPlatformAssistant
  return async (input) => {
    let plan: AssistantPlanResponse
    try {
      plan = await options.runtime.plan({
        message: input.message,
        history: input.history,
        tools: input.tools,
        pageContext: options.pageContext?.(),
      })
    } catch {
      input.onSource?.(msg('运行时不可用，已回退到本地规划'))
      return fallback(input)
    }
    const declared = new Set(input.tools.map((tool) => tool.name))
    const intents: AssistantIntent[] = []
    for (const intent of plan.intents) {
      if (intent?.kind === 'message') {
        // The runtime repeats its headline in both `text` and a message intent;
        // keep one bubble.
        if (typeof intent.text === 'string' && intent.text && intent.text !== plan.text) {
          intents.push({ kind: 'message', text: intent.text })
        }
        continue
      }
      if (intent?.kind !== 'tool') continue
      if (typeof intent.tool !== 'string' || !declared.has(intent.tool)) continue
      intents.push({
        kind: 'tool',
        tool: intent.tool,
        arguments: isRecord(intent.arguments) ? intent.arguments : {},
        ...(typeof intent.label === 'string' && intent.label ? { label: intent.label } : {}),
      })
    }
    const out: AssistantIntent[] = []
    if (plan.note) out.push({ kind: 'message', text: plan.note })
    if (plan.text && !intents.some((intent) => intent.kind === 'message' && intent.text === plan.text)) {
      out.push({ kind: 'message', text: plan.text })
    }
    out.push(...intents)
    if (!out.length) {
      input.onSource?.(msg('本地规划'))
      return fallback(input)
    }
    input.onSource?.(plan.mode === 'llm' ? msg('平台模型') : msg('本地规划'))
    return out
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
