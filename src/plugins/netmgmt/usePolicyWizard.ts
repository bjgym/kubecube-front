import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { ApiClient } from './domain/api'
import {
  canTransferWizard,
  existingRestrictions,
  replaceRule,
  replacementOptions,
  startWizard,
  wizardPlan,
  type WizardValues,
} from './domain/policy-wizard'
import type { EditorLaunch } from './EditorView'

function useNamespaceWorkloads(api: ApiClient, cluster: string, namespace: string, enabled: boolean) {
  return useQuery({
    queryKey: ['netmgmt', 'workloads', cluster, namespace || null],
    queryFn: ({ signal }) => api.listWorkloads(cluster, { scope: 'namespace', namespace }, signal),
    enabled: enabled && !!namespace,
  })
}

export function usePolicyWizard(api: ApiClient, cluster: string, launch: EditorLaunch, enabled: boolean) {
  const { namespace, seed } = launch
  const [values, setValues] = useState(() => startWizard(seed, launch.direction))
  const [peerNamespace, setPeerNamespace] = useState(
    () => [seed?.from?.namespace, seed?.to?.namespace].find((name) => name && namespace !== name) ?? '',
  )
  const workloads = useNamespaceWorkloads(api, cluster, namespace, enabled)
  const peers = useNamespaceWorkloads(api, cluster, peerNamespace, enabled)
  const policies = useQuery({
    queryKey: ['netmgmt', 'policies', cluster, namespace],
    queryFn: ({ signal }) => api.listPolicies(cluster, namespace, signal),
    enabled,
  })
  const items = [...(workloads.data ?? []), ...(peerNamespace ? (peers.data ?? []) : [])]
  const plan = wizardPlan(namespace, values, items)
  const restrictions = existingRestrictions(plan, values.direction, policies.isError ? undefined : policies.data)
  const options = replacementOptions(plan, values.direction, restrictions?.policies ?? [])
  const selection = options.find((item) => item.key === values.replace)
  const detail = useQuery({
    queryKey: ['netmgmt', 'wizard-detail', cluster, namespace, selection?.key],
    queryFn: ({ signal }) => api.getPolicy(cluster, namespace, selection!.policy.name, signal),
    enabled: enabled && !!selection,
    gcTime: 0,
  })
  const candidate = replaceRule(plan, values.direction, selection, detail.data)
  const loading = workloads.isFetching || (!!peerNamespace && peers.isFetching) || policies.isFetching || detail.isFetching
  const unavailable = workloads.isError || (!!peerNamespace && peers.isError)
  const stale = !!values.replace && (!candidate || detail.isError)
  const refresh = () => {
    void workloads.refetch()
    if (peerNamespace) void peers.refetch()
    void policies.refetch()
    if (selection) void detail.refetch()
  }
  const change = (patch: Partial<WizardValues>) => {
    setValues((current) => {
      const subject = current.direction === 'ingress' ? 'to' : 'from'
      const reset = subject in patch || 'direction' in patch || 'isolate' in patch
      return { ...current, ...patch, replace: reset ? undefined : 'replace' in patch ? patch.replace : current.replace }
    })
  }
  return {
    values,
    change,
    items,
    plan,
    restrictions,
    options,
    selection,
    candidate,
    loading,
    unavailable,
    stale,
    refresh,
    reset: () => {
      setPeerNamespace('')
      setValues(startWizard())
    },
    canTransfer: canTransferWizard(values, plan, !loading && !unavailable),
    duplicate: !values.replace && policies.data?.some((policy) => policy.name === plan.draft.name.trim()),
    blocked: loading || unavailable || stale || !!plan.errors.length,
  }
}
