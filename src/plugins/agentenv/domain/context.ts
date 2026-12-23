import type { AgentEnvApi } from './api'
import { createContext, useContext } from 'react'

export interface AgentEnvScope {
  cluster: string
  namespace: string
  tenant: string
  tenantOptions?: { value: string; label: string }[]
  project: string
  /** True when the workspace covers every namespace of the selected cluster. */
  allNamespaces?: boolean
  /** Namespaces the workspace scope can currently reach. */
  namespaces?: string[]
}

export interface AgentEnvContext {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
  /** A namespace-grain workspace: only readonly AI environments are available. */
  restricted?: boolean
}

export const AgentEnvContextStore = createContext<AgentEnvContext | null>(null)

export function useAgentEnvContext(): AgentEnvContext {
  const context = useContext(AgentEnvContextStore)
  if (!context) throw new Error('useAgentEnvContext must be used inside AgentEnvContextStore.Provider')
  return context
}
