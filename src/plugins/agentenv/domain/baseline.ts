import { msg } from '@/shell/i18n/messages'
import type { ExposedEndpoint, PipelineStageSpec, ProjectType } from './types'

export const projectTypeOptions: Array<{ value: ProjectType; label: string }> = [
  { value: 'java', label: 'Java' },
  { value: 'go', label: 'Go' },
  { value: 'node', label: 'Node.js' },
  { value: 'web_spa', label: 'Web SPA' },
  { value: 'python', label: 'Python' },
  { value: 'dockerfile', label: 'Dockerfile' },
]

export function projectTypeLabel(value: ProjectType | string | undefined): string {
  return projectTypeOptions.find((item) => item.value === value)?.label || value || '-'
}

export function objectJSON(value: Record<string, unknown> | undefined): string {
  if (!value || Object.keys(value).length === 0) return '{}'
  return JSON.stringify(value, null, 2)
}

export function stringMapJSON(value: Record<string, string> | undefined): string {
  if (!value || Object.keys(value).length === 0) return '{}'
  return JSON.stringify(value, null, 2)
}

export function parseObjectJSON(value: string | undefined, label: string): Record<string, unknown> {
  if (!value?.trim()) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (error) {
    const detail = error instanceof Error ? error.message : msg('格式错误')
    const position = detail.match(/position (\d+)/)?.[1]
    const line = position ? value.slice(0, Number(position)).split('\n').length : value.split('\n').length
    throw new Error(msg('{{0}} 第 {{1}} 行不是有效 JSON，请检查引号和逗号', label, line), { cause: error })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(msg('{{0}} 必须是 JSON 对象', label))
  return parsed as Record<string, unknown>
}

export function parseStringMapJSON(value: string | undefined, label: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(parseObjectJSON(value, label)).map(([key, item]) => {
      if (typeof item !== 'string') {
        throw new Error(msg('{{0}} 的 {{1}} 必须是字符串值', label, key))
      }
      return [key, String(item)]
    }),
  )
}

export function stageEditorValue(stage: PipelineStageSpec): PipelineStageSpec {
  return {
    ...stage,
    params: stage.params ?? {},
    env: stage.env ?? {},
  }
}

export function endpointUrls(endpoint: ExposedEndpoint): string[] {
  const candidates = [
    ...(Array.isArray(endpoint.urls) ? endpoint.urls : []),
    ...(Array.isArray(endpoint.addresses) ? endpoint.addresses : []),
    endpoint.internal_host,
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
  return [...new Set(candidates)]
}

export function normalizeEndpointUrl(addr: string): string {
  const value = addr.trim()
  if (!value) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value
  return `http://${value}`
}

export function endpointPrimaryUrl(endpoint: ExposedEndpoint, currentHost = ''): string {
  const urls = endpointUrls(endpoint).map(normalizeEndpointUrl).filter(Boolean)
  if (currentHost) {
    const matching = urls.find((value) => {
      try {
        return new URL(value).hostname === currentHost
      } catch {
        return false
      }
    })
    if (matching) return matching
  }
  return urls.at(-1) ?? ''
}

export const RESERVED_RUNTIME_PORTS = [18080, 18081, 18082, 18088, 18089, 6080, 5900, 9222] as const

export function isReservedRuntimePort(port: number): boolean {
  return (RESERVED_RUNTIME_PORTS as readonly number[]).includes(port) || (port >= 28000 && port <= 28999)
}
