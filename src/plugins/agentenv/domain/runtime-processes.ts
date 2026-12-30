import { queryOptions } from '@tanstack/react-query'
import type { AgentEnvApi } from './api'

export const RUNTIME_PROCESS_REFRESH_MS = 3000

export function runtimeProcessesQueryOptions(api: AgentEnvApi, envId: string) {
  return queryOptions({
    queryKey: ['agentenv', 'environment-processes', envId],
    queryFn: ({ signal }) => api.getEnvironmentProcesses(envId, { signal }),
    staleTime: 0,
    retry: false,
  })
}

export function runtimeProcessLogsQueryOptions(api: AgentEnvApi, envId: string, processId: string) {
  return queryOptions({
    queryKey: ['agentenv', 'environment-process-logs', envId, processId],
    queryFn: ({ signal }) => api.getEnvironmentProcessLogs(envId, processId, { signal }),
    staleTime: 0,
    retry: false,
  })
}
