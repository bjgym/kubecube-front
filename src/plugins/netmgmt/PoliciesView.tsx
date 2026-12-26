import { Alert, Button, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd'
import { Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import type { ApiClient } from './domain/api'
import { formatPolicySelector } from './domain/format'
import { classifyFailure } from './domain/reasons'
import type { PolicyListItem } from './domain/types'
import type { EditorLaunch } from './EditorView'
import { JsonBlock } from './components/JsonBlock'
import { StateBlock } from './components/StateBlock'

const ALL_NAMESPACES = '__all__'

export function PoliciesView({
  api,
  cluster,
  namespace,
  readOnly,
  onOpenEditor,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  readOnly: boolean
  onOpenEditor?: (launch: EditorLaunch) => void
}) {
  const fixedNamespace = namespace?.trim() ?? ''
  const [selectedNamespace, setSelectedNamespace] = useState(fixedNamespace)
  const [inspect, setInspect] = useState<PolicyListItem | null>(null)
  const namespaces = useQuery({
    queryKey: ['netmgmt', 'namespaces', cluster],
    queryFn: ({ signal }) => api.listNamespaces(cluster, signal),
    enabled: !fixedNamespace,
  })
  const namespaceError = namespaces.error ? classifyFailure(namespaces.error) : null
  const namespaceNames = namespaces.data?.map((item) => item.name) ?? []
  const listingAll = !fixedNamespace && selectedNamespace === ALL_NAMESPACES
  const effectiveNamespace = fixedNamespace || (listingAll ? '' : selectedNamespace || (!namespaceError ? (namespaceNames[0] ?? '') : ''))
  const canList = listingAll ? namespaceNames.length > 0 : Boolean(effectiveNamespace)
  const policies = useQuery({
    queryKey: ['netmgmt', 'policies', cluster, listingAll ? ALL_NAMESPACES : effectiveNamespace, listingAll ? namespaceNames : undefined],
    queryFn: async ({ signal }) => {
      if (listingAll) {
        const groups = await Promise.all(namespaceNames.map((name) => api.listPolicies(cluster, name, signal)))
        return groups.flat()
      }
      return api.listPolicies(cluster, effectiveNamespace, signal)
    },
    enabled: canList,
  })
  const detail = useQuery({
    queryKey: ['netmgmt', 'policy-detail', cluster, inspect?.namespace, inspect?.name],
    queryFn: ({ signal }) => api.getPolicy(cluster, inspect!.namespace, inspect!.name, signal),
    enabled: inspect !== null,
  })

  const policyError = policies.error ? classifyFailure(policies.error) : null

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="policies-view">
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text strong>命名空间</Typography.Text>
        {fixedNamespace ? (
          <StatusBadge tone="info">{fixedNamespace}</StatusBadge>
        ) : namespaceError ? (
          <Input
            className="w-64 max-w-full"
            value={listingAll ? '' : selectedNamespace}
            placeholder="手动输入命名空间"
            onChange={(event) => setSelectedNamespace(event.target.value)}
          />
        ) : (
          <Select
            showSearch
            className="w-64 max-w-full"
            value={selectedNamespace || effectiveNamespace || undefined}
            placeholder="选择命名空间"
            loading={namespaces.isLoading}
            options={[{ value: ALL_NAMESPACES, label: '全部命名空间' }, ...namespaceNames.map((name) => ({ value: name, label: name }))]}
            onChange={(value) => setSelectedNamespace(value)}
          />
        )}
        {readOnly ? <StatusBadge tone="info">命名空间只读</StatusBadge> : <StatusBadge tone="success">集群写入预览</StatusBadge>}
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={policies.isFetching}
          disabled={!canList}
          onClick={() => void policies.refetch()}
        >
          刷新
        </Button>
        {readOnly ? null : (
          <Button
            type="primary"
            size="small"
            icon={<Plus size={14} />}
            disabled={!effectiveNamespace}
            onClick={() => onOpenEditor?.({ mode: 'create', namespace: effectiveNamespace })}
          >
            新建策略
          </Button>
        )}
      </div>

      {namespaceError ? (
        <Alert type="warning" showIcon message={namespaceError.title} description={`${namespaceError.message}（可手动输入命名空间）`} />
      ) : null}
      {readOnly ? (
        <Alert type="info" showIcon message="命名空间作用域只读；编辑、删除和写入入口均已关闭。" />
      ) : (
        <Alert type="info" showIcon message="所有变更都会先取得集群级完整预览；命名空间级图只用于阅读和定位。" />
      )}

      <StateBlock
        loading={policies.isLoading}
        error={policyError}
        empty={!canList || (!policies.isLoading && !policyError && (policies.data?.length ?? 0) === 0)}
        emptyText={listingAll ? '当前集群下没有 NetworkPolicy' : effectiveNamespace ? '该命名空间下没有 NetworkPolicy' : '请先选择命名空间'}
        loadingText="正在读取 NetworkPolicy"
        minHeight={280}
        onRetry={() => void policies.refetch()}
      >
        <Section title="NetworkPolicy" extra={<Typography.Text type="secondary">共 {policies.data?.length ?? 0} 条</Typography.Text>}>
          <Table<PolicyListItem>
            rowKey={(row) => `${row.namespace}/${row.name}`}
            size="small"
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            dataSource={policies.data ?? []}
            scroll={{ x: 1080 }}
            columns={[
              { title: '命名空间', dataIndex: 'namespace', width: 180 },
              { title: '名称', dataIndex: 'name', minWidth: 220 },
              {
                title: '规则摘要',
                key: 'summary',
                minWidth: 300,
                render: (_value, row) => (
                  <div>
                    <Typography.Text>{formatPolicySelector(row.ruleSummary)}</Typography.Text>
                    <Typography.Text type="secondary" className="mt-1 block text-xs">
                      入站 {row.ruleSummary.ingressRuleCount} 条 · 出站 {row.ruleSummary.egressRuleCount} 条
                    </Typography.Text>
                  </div>
                ),
              },
              {
                title: '策略类型',
                key: 'types',
                width: 160,
                render: (_value, row) =>
                  row.ruleSummary.policyTypes.length ? (
                    <Space size={[4, 4]} wrap>
                      {row.ruleSummary.policyTypes.map((type) => (
                        <Tag key={type}>{type}</Tag>
                      ))}
                    </Space>
                  ) : (
                    <Typography.Text type="secondary">未声明</Typography.Text>
                  ),
              },
              { title: '版本', dataIndex: 'resourceVersion', width: 110 },
              {
                title: '操作',
                key: 'actions',
                width: readOnly ? 110 : 260,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => setInspect(row)}>
                      查看规则
                    </Button>
                    {readOnly ? null : (
                      <>
                        <Button
                          type="link"
                          size="small"
                          onClick={() => onOpenEditor?.({ mode: 'update', namespace: row.namespace, name: row.name, listItem: row })}
                        >
                          编辑并预览
                        </Button>
                        <Button
                          type="link"
                          danger
                          size="small"
                          icon={<Trash2 size={13} />}
                          onClick={() => onOpenEditor?.({ mode: 'delete', namespace: row.namespace, name: row.name, listItem: row })}
                        >
                          删除并预览
                        </Button>
                      </>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Section>
      </StateBlock>

      <Modal
        open={inspect !== null}
        title={inspect ? `${inspect.namespace}/${inspect.name}` : 'NetworkPolicy'}
        width="min(820px, 96vw)"
        footer={null}
        destroyOnHidden
        onCancel={() => setInspect(null)}
      >
        <StateBlock
          loading={detail.isLoading}
          error={detail.error ? classifyFailure(detail.error) : null}
          onRetry={() => void detail.refetch()}
        >
          {detail.data ? (
            <Space orientation="vertical" size={12} className="w-full">
              <Alert
                type="info"
                showIcon
                message={`目标 UID ${detail.data.targetUID || '—'} · 版本 ${detail.data.targetResourceVersion || '—'}`}
              />
              <JsonBlock title="NetworkPolicy 对象" value={detail.data.object} open />
            </Space>
          ) : null}
        </StateBlock>
      </Modal>
    </section>
  )
}
