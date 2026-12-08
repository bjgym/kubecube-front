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
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 对象`)
  return parsed as Record<string, unknown>
}

export function parseStringMapJSON(value: string | undefined, label: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(parseObjectJSON(value, label)).map(([key, item]) => {
      if (item === null || item === undefined || Array.isArray(item) || typeof item === 'object') {
        throw new Error(`${label} 的 ${key} 必须是字符串值`)
      }
      return [key, String(item)]
    }),
  )
}

export function pipelineRunStatusColor(value: string | undefined): string {
  if (value === 'succeeded' || value === 'ready') return 'success'
  if (value === 'failed' || value === 'cancelled') return 'error'
  if (value === 'running' || value === 'deploying') return 'processing'
  if (value === 'queued' || value === 'pending') return 'warning'
  return 'default'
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

export function endpointPrimaryUrl(endpoint: ExposedEndpoint, currentHost = ''): string {
  const urls = endpointUrls(endpoint)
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
