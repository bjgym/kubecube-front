import type { AgentEnvApi } from './api'
import { createContext, useContext } from 'react'

export interface AgentEnvScope {
  cluster: string
  registrationUID?: string
  namespace: string
  tenant: string
  tenantOptions?: { value: string; label: string }[]
  project: string
  /** True when the workspace covers every namespace of the selected cluster. */
  allNamespaces?: boolean
  /** Namespaces the workspace scope can currently reach. */
  namespaces?: string[]
  /** Tenant/project choices the session migration wizard can prefill. */
  tenants?: Array<{ name: string; uid?: string }>
  projects?: Array<{ name: string; uid?: string }>
}

export interface AgentEnvContext {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
  tenantAdmin?: boolean
  projectAdmin?: boolean
  /** A namespace-grain workspace cannot create runtime environments. */
  restricted?: boolean
  /** Signed-in account used as the owner of a migrated resource session. */
  currentUser?: string
}

export const AgentEnvContextStore = createContext<AgentEnvContext | null>(null)

export function useAgentEnvContext(): AgentEnvContext {
  const context = useContext(AgentEnvContextStore)
  if (!context) throw new Error('useAgentEnvContext must be used inside AgentEnvContextStore.Provider')
  return context
}
