import { labelPatch, nodeInputError } from '@/domain/cluster-safety'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Descriptions, Form, Input, Modal, Space, Table, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { FileCode2, Pencil, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { DashboardPanels } from '../monitoring/DashboardPanels'
import { ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { statusLabel } from '@/domain/status-label'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { toYAML } from '@/utils/yaml'
import { record, userFacingError, YamlEditorModal } from '../shared'
import { clusterPodDefinition, nodeDefinition } from './definitions'

function entriesText(value: Record<string, unknown> | undefined): string {
  return Object.entries(value || {})
    .map(([key, entry]) => `${key}=${String(entry)}`)
    .join('\n')
}

function parseEntries(value: string): Record<string, string> {
  return Object.fromEntries(
    value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf('=')
        return index < 0 ? [line, ''] : [line.slice(0, index).trim(), line.slice(index + 1)]
      })
      .filter(([key]) => key),
  )
}

function taintsText(value: unknown): string {
  return Array.isArray(value)
    ? value
        .map((taint) => {
          const item = record(taint)
          return `${item.key}${item.value ? `=${item.value}` : ''}:${item.effect}`
        })
        .join('\n')
    : ''
}

function parseTaints(value: string): Array<Record<string, string>> {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [rawKey, effect = 'NoSchedule'] = line.split(':')
      const [key, taintValue = ''] = rawKey!.split('=')
      return { key: key!.trim(), ...(taintValue ? { value: taintValue.trim() } : {}), effect: effect.trim() || 'NoSchedule' }
    })
}

export function NodeDetailPage({ ctx, clusterName, nodeName }: { ctx: Context; clusterName: string; nodeName: string }) {
  const queryClient = useQueryClient()
  const [editOpen, setEditOpen] = useState(false)
  const [yamlOpen, setYamlOpen] = useState(false)
  const [form] = Form.useForm<{ labels: string; taints: string }>()
  const nodeQuery = useQuery({
    queryKey: ['node-detail', clusterName, nodeName],
    queryFn: () => resourceApi.get(nodeDefinition, { cluster: clusterName, name: nodeName }),
  })
  const [podLimit, setPodLimit] = useState(1000)
  const labels = Form.useWatch('labels', form) || ''
  const taints = Form.useWatch('taints', form) || ''
  const error = nodeInputError(labels) || nodeInputError(taints, true)
  const podsQuery = useQuery({
    queryKey: ['node-pods', clusterName, nodeName, podLimit],
    queryFn: () =>
      resourceApi.list(
        clusterPodDefinition,
        { cluster: clusterName },
        {
          pageNum: 1,
          pageSize: podLimit,
          fieldSelector: `spec.nodeName=${nodeName}`,
        },
      ),
  })
  const node = nodeQuery.data
  const updateMutation = useMutation({
    mutationFn: (values: { labels: string; taints: string }) =>
      resourceApi.patch(
        nodeDefinition,
        { cluster: clusterName, name: nodeName },
        {
          metadata: {
            resourceVersion: node?.metadata.resourceVersion,
            labels: labelPatch(node?.metadata.labels || {}, parseEntries(values.labels)),
          },
          spec: { taints: parseTaints(values.taints) },
        },
        'merge',
      ),
    onSuccess: async () => {
      void message.success('节点标签与污点已更新')
      setEditOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['node-detail', clusterName, nodeName] })
    },
  })
  const conditions = Array.isArray(record(node?.status).conditions) ? record(node?.status).conditions : []
  const podColumns: TableColumnsType<KubeResource> = [
    {
      title: 'Pod',
      key: 'name',
      render: (_, p) => (
        <Button
          type="link"
          onClick={() =>
            void ctx.router.navigate(
              '/control/pods/' +
                encodeURIComponent(p.metadata.name) +
                '/info?' +
                new URLSearchParams({ cluster: clusterName, namespace: p.metadata.namespace || '' }),
            )
          }
        >
          {p.metadata.name}
        </Button>
      ),
    },
    { title: '空间', key: 'namespace', width: 180, render: (_value, pod) => pod.metadata.namespace || '—' },
    {
      title: '状态',
      key: 'phase',
      width: 110,
      render: (_value, pod) => (
        <StatusBadge status={String(record(pod.status).phase || '')}>{statusLabel(record(pod.status).phase)}</StatusBadge>
      ),
    },
    { title: 'Pod IP', key: 'ip', width: 140, render: (_value, pod) => String(record(pod.status).podIP || '—') },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '资源管理', '节点详情']}
        title={nodeName}
        description={`所属集群：${clusterName}`}
        actions={
          <>
            <Button
              onClick={() => void ctx.router.navigate(`/platform/cluster/${encodeURIComponent(clusterName)}/node${ctx.router.search}`)}
            >
              返回节点列表
            </Button>
            <Button
              icon={<Pencil size={14} />}
              disabled={!node}
              onClick={() => {
                form.setFieldsValue({ labels: entriesText(node?.metadata.labels), taints: taintsText(record(node?.spec).taints) })
                setEditOpen(true)
              }}
            >
              编辑标签与污点
            </Button>
            <Button icon={<FileCode2 size={14} />} disabled={!node} onClick={() => setYamlOpen(true)}>
              只读 YAML
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              loading={nodeQuery.isFetching || podsQuery.isFetching}
              onClick={() => void Promise.all([nodeQuery.refetch(), podsQuery.refetch()])}
            >
              刷新
            </Button>
          </>
        }
      />
      {nodeQuery.isError ? (
        <div className="mb-3">
          <ErrorState description={userFacingError(nodeQuery.error)} onRetry={() => void nodeQuery.refetch()} />
        </div>
      ) : null}
      {node ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'CPU 容量 / 可分配',
                value: `${String(record(node.status).capacity?.cpu || '—')} / ${String(record(node.status).allocatable?.cpu || '—')}`,
              },
              {
                label: '内存容量 / 可分配',
                value: `${String(record(node.status).capacity?.memory || '—')} / ${String(record(node.status).allocatable?.memory || '—')}`,
              },
              {
                label: 'Pod 容量 / 可分配',
                value: `${String(record(node.status).capacity?.pods || '—')} / ${String(record(node.status).allocatable?.pods || '—')}`,
              },
              { label: '调度状态', value: record(node.spec).unschedulable ? '禁止调度' : '允许调度' },
            ].map((item) => (
              <Panel key={item.label}>
                <PanelBody>
                  <Typography.Text type="secondary">{item.label}</Typography.Text>
                  <strong className="mt-2 block text-lg">{item.value}</strong>
                </PanelBody>
              </Panel>
            ))}
          </div>
          <Panel className="mt-4">
            <PanelBody>
              <Section title="节点监控">
                {/* The node's three `kube_node_*` queries had nowhere to render;
                    the node dashboard is the platform's own definition. */}
                <DashboardPanels
                  contextKind="node"
                  cluster={clusterName}
                  namespace={''}
                  rangeMinutes={60}
                  refreshMs={0}
                  contextValues={{
                    tenant: '',
                    project: '',
                    cluster: clusterName,
                    namespace: '',
                    instance: '',
                    workload: '',
                    node: node.metadata.name,
                  }}
                />
              </Section>
              <Descriptions
                bordered
                size="small"
                column={{ xs: 1, md: 2 }}
                items={[
                  { key: 'name', label: '节点名称', children: node.metadata.name },
                  { key: 'created', label: '创建时间', children: formatDate(node.metadata.creationTimestamp) },
                  { key: 'os', label: '操作系统', children: String(record(record(node.status).nodeInfo).osImage || '—') },
                  { key: 'kubelet', label: 'Kubelet', children: String(record(record(node.status).nodeInfo).kubeletVersion || '—') },
                  {
                    key: 'runtime',
                    label: '容器运行时',
                    children: String(record(record(node.status).nodeInfo).containerRuntimeVersion || '—'),
                  },
                  { key: 'arch', label: '架构', children: String(record(record(node.status).nodeInfo).architecture || '—') },
                ]}
              />
              <Section title="状态条件" className="mt-4">
                <Table
                  size="small"
                  pagination={false}
                  rowKey={(row) => String(record(row).type)}
                  dataSource={conditions}
                  columns={[
                    { title: '类型', render: (_value, row) => record(row).type },
                    {
                      title: '状态',
                      render: (_value, row) => (
                        <StatusBadge status={record(row).status === 'True' ? 'Ready' : 'NotReady'}>
                          {String(record(row).status)}
                        </StatusBadge>
                      ),
                    },
                    { title: '原因', render: (_value, row) => String(record(row).reason || '—') },
                    { title: '时间', render: (_value, row) => formatDate(record(row).lastTransitionTime as string | undefined, true) },
                  ]}
                />
              </Section>
            </PanelBody>
          </Panel>
          <Panel className="mt-4">
            <PanelToolbar
              start={
                <Space>
                  <SectionTitle>节点上的 Pod</SectionTitle>已载入 {podsQuery.data?.items.length ?? 0} /{' '}
                  {podsQuery.data?.total ?? '总数未知'}{' '}
                  {((podsQuery.data?.total ?? 0) > (podsQuery.data?.items.length ?? 0) ||
                    (!podsQuery.data?.total && podsQuery.data?.items.length === podLimit)) && (
                    <Button onClick={() => setPodLimit((v) => v + 1000)}>继续加载</Button>
                  )}
                </Space>
              }
              end={
                <Button icon={<RefreshCw size={14} />} loading={podsQuery.isFetching} onClick={() => void podsQuery.refetch()}>
                  刷新
                </Button>
              }
            />
            <Table
              rowKey={(pod) => `${pod.metadata.namespace}/${pod.metadata.name}`}
              loading={podsQuery.isLoading}
              columns={podColumns}
              dataSource={podsQuery.data?.items || []}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
            />
          </Panel>
        </>
      ) : nodeQuery.isLoading ? (
        <LoadingState text="正在加载节点信息" />
      ) : null}

      <Modal
        open={editOpen}
        title={`编辑节点 · ${nodeName}`}
        okText="保存修改"
        cancelText="取消"
        confirmLoading={updateMutation.isPending}
        destroyOnHidden
        onCancel={() => setEditOpen(false)}
        okButtonProps={{ disabled: !!error }}
        onOk={() => !error && form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={(values) => !error && updateMutation.mutate(values)}>
          <Form.Item name="labels" label="Labels（每行 key=value）">
            <Input.TextArea rows={6} className="font-mono" />
          </Form.Item>
          <Form.Item name="taints" label="Taints（每行 key=value:effect）">
            <Input.TextArea rows={5} className="font-mono" placeholder="dedicated=gpu:NoSchedule" />
          </Form.Item>
          <Typography.Paragraph>省略 effect 取 NoSchedule，阻止新的不匹配 Pod 调度。NoExecute 也可能驱逐现有 Pod。</Typography.Paragraph>
          {error ? (
            <Typography.Text type="danger">{error}</Typography.Text>
          ) : (
            <div className="break-all">
              {Object.entries(labelPatch(node?.metadata.labels || {}, parseEntries(labels)))
                .filter(([k, v]) => node?.metadata.labels?.[k] !== v)
                .map(([k, v]) => (
                  <div key={k}>{v === null ? '删除标签 ' + k : '设置标签 ' + k + '=' + v}</div>
                ))}
              <strong>保存后的污点（{parseTaints(taints).length}）</strong>
              {parseTaints(taints).map((t, i) => (
                <div key={i}>
                  {t.key}={t.value || ''} · {t.effect}
                </div>
              ))}
            </div>
          )}
        </Form>
      </Modal>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={`${nodeName} · 节点只读 YAML`}
        value={node ? toYAML(node) : ''}
        readOnly
        onCancel={() => setYamlOpen(false)}
      />
    </div>
  )
}
