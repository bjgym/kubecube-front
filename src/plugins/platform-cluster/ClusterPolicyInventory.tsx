import { useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Select } from 'antd'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
import type { KubeResource } from '@/types/api'
import { userFacingError } from '../shared'
import { PolicyDialog } from '../netmgmt/components/PolicyDialog'
import { PolicyInventory } from '../netmgmt/PoliciesView'
import { summarizePolicy } from '../netmgmt/domain/policy-reader'
import type { PolicyRef } from '../netmgmt/domain/types'
import { clusterNetworkPolicyDefinition } from './definitions'

// This fallback must work without the netmgmt API, including on clusters
// where the optional service is temporarily unavailable.
async function listPolicies(cluster: string, signal: AbortSignal) {
  const rows = new Map<string, KubeResource>()
  for (let pageNum = 1; ; pageNum++) {
    signal.throwIfAborted()
    const page = await resourceApi.list(
      clusterNetworkPolicyDefinition,
      { cluster },
      { pageNum, pageSize: 500, sortName: 'metadata.name', sortOrder: 'asc', sortFunc: 'string' },
    )
    const size = rows.size
    for (const policy of page.items) rows.set(policy.metadata.namespace + '/' + policy.metadata.name, policy)
    if (page.metadata?.continue || (page.total !== undefined && rows.size < page.total && size === rows.size))
      return { rows, partial: true }
    if (page.total === undefined || rows.size >= page.total) return { rows, partial: false }
  }
}

export function ClusterPolicyInventory({ cluster, onManage }: { cluster: string; onManage?: (policy?: PolicyRef) => void }) {
  const msg = useMessage()

  const [inspect, setInspect] = useState<PolicyRef | null>(null)
  const [scope, setScope] = useState('')
  const query = useQuery({ queryKey: ['cluster-resources', cluster, 'network'], queryFn: ({ signal }) => listPolicies(cluster, signal) })
  const objects = Array.from(query.data?.rows.values() ?? [])
  const namespaces = [...new Set(objects.map((obj) => obj.metadata.namespace).filter((ns): ns is string => Boolean(ns)))].sort()
  const items = objects
    .filter((obj) => !scope || obj.metadata.namespace === scope)
    .map((obj) => ({
      name: obj.metadata.name,
      namespace: obj.metadata.namespace || '',
      resourceVersion: obj.metadata.resourceVersion || '',
      uid: obj.metadata.uid || '',
      ruleSummary: summarizePolicy({ ...obj }),
      spec: obj.spec,
    }))
  const current = inspect ? query.data?.rows.get(inspect.namespace + '/' + inspect.name) : undefined
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 p-3 [overflow-wrap:anywhere]" data-testid="cluster-policies">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-lg">{msg('网络策略')}</strong>
        <span className="text-sm text-ink-sub">
          {onManage ? msg('基础清单 · 只读') : msg('只读清单 · 网络分析与变更功能未启用或当前账号无权访问')}
        </span>
        {onManage ? (
          <Button className="ml-auto" onClick={() => onManage()}>
            {msg('进入网络管理')}
          </Button>
        ) : null}
      </div>
      {query.error ? (
        <Alert
          type="warning"
          title={msg('策略清单加载失败')}
          description={userFacingError(query.error)}
          showIcon
          action={<Button onClick={() => void query.refetch()}>{msg('重试')}</Button>}
        />
      ) : null}
      {query.data?.partial ? <Alert type="warning" showIcon title={msg('清单未读完，当前只展示已读取的策略。')} /> : null}
      <PolicyInventory
        items={items}
        namespace={scope}
        onInspect={setInspect}
        loading={query.isLoading}
        partial={query.data?.partial || query.isError}
        toolbarStart={
          <Select
            aria-label={msg('筛选策略命名空间')}
            showSearch
            className="w-52 max-w-full"
            value={scope}
            onChange={setScope}
            options={[{ value: '', label: msg('全部命名空间') }, ...namespaces.map((ns) => ({ value: ns, label: ns }))]}
          />
        }
      />
      {inspect ? (
        <PolicyDialog
          key={inspect.namespace + '/' + inspect.name}
          policy={inspect}
          cluster={cluster}
          object={current ? { ...current } : undefined}
          onClose={() => setInspect(null)}
          onInspect={setInspect}
          onEdit={onManage ? () => onManage(inspect) : undefined}
          editLabel={msg('查看网络解释')}
        />
      ) : null}
    </section>
  )
}
