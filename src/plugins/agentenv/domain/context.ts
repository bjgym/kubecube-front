import type { AgentEnvApi } from './api'
import { createContext, useContext } from 'react'

export interface AgentEnvScope {
  cluster: string
  namespace: string
  tenant: string
  project: string
}

export interface AgentEnvContext {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
}

export const AgentEnvContextStore = createContext<AgentEnvContext | null>(null)

export function useAgentEnvContext(): AgentEnvContext {
  const context = useContext(AgentEnvContextStore)
  if (!context) throw new Error('useAgentEnvContext must be used inside AgentEnvContextStore.Provider')
  return context
}
