import type { E2ERun, LLMProvider, LLMWireAPI } from './types'

export function providerAvailable(provider: LLMProvider, tenant?: string) {
  return provider.enabled && (provider.scope !== 'tenant' || !provider.tenant || provider.tenant === tenant)
}

export function effectiveExpiry(minutes: number, expiry?: string, now = Date.now()) {
  const max = Date.parse(expiry ?? '')
  return new Date(Math.min(now + minutes * 60000, Number.isFinite(max) && max > 0 ? max : Infinity))
}
export function runActive(run?: Pick<E2ERun, 'status'>) {
  return run?.status === 'queued' || run?.status === 'running'
}
export const wirePaths: Record<LLMWireAPI, string> = {
  'openai-chat': '/v1/chat/completions',
  'openai-responses': '/v1/responses',
  'anthropic-messages': '/v1/messages',
  gemini: '/v1beta/models/{model}:generateContent',
}
export function wireAllowed(protocol: LLMProvider['protocol'], format: string) {
  return protocol === 'openai'
    ? format.startsWith('openai-')
    : protocol === 'anthropic'
      ? format === 'anthropic-messages'
      : format === 'gemini'
}
export const cliHelp =
  'Claude 调用 /v1/messages，Codex 需要 /v1/responses，Gemini 使用 /v1beta/models，OpenCode 以客户端配置为准。仅透传，不转换协议。目录和能力标记不代表连通性测试通过。'
