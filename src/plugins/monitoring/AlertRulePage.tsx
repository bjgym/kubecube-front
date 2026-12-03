import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Modal, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { clusterApi } from '@/api/cluster'
import { PageHeader } from '@/shell/components/PageHeader'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import {
  emptyNormalRule,
  normalDimensions,
  normalOperators,
  normalRuleExpression,
  parseExtendInfo,
  type NormalRule,
} from '@/domain/alert-rule'
import { record, userFacingError } from '../shared'

export const prometheusRuleDefinition: ResourceDefinition = {
  plural: 'prometheusrules',
  kind: 'PrometheusRule',
  group: 'monitoring.coreos.com',
  version: 'v1',
  namespaced: true,
}

export const alertmanagerConfigDefinition: ResourceDefinition = {
  plural: 'alertmanagerconfigs',
  kind: 'AlertmanagerConfig',
  group: 'monitoring.coreos.com',
  version: 'v1alpha1',
  namespaced: true,
}

interface RuleGroup {
  name?: string
  rules?: Array<{ labels?: Record<string, string> }>
}

function groups(resource: KubeResource): RuleGroup[] {
  const value = record(resource.spec).groups
  return Array.isArray(value) ? (value as RuleGroup[]) : []
}

function ruleCount(resource: KubeResource): number {
  return groups(resource).reduce((sum, group) => sum + (group.rules?.length || 0), 0)
}

function severities(resource: KubeResource): string[] {
  return [
    ...new Set(
      groups(resource).flatMap((group) =>
        (group.rules || []).flatMap((rule) => {
          const severity = rule.labels?.severity
          return severity ? [severity] : []
        }),
      ),
    ),
  ]
}

export function AlertRuleListPage({ ctx, platform }: { ctx: Context; platform: boolean }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const platformControlCluster = scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''
  const [cluster, setCluster] = useState(platform ? scope.cluster : scope.cluster)
  const [keyword, setKeyword] = useState('')
  const clustersQuery = useQuery({ queryKey: ['alert-clusters'], queryFn: () => clusterApi.list({ prune: true }), enabled: platform })
  const clusters = clustersQuery.data?.items || []
  const targetCluster = cluster || (platform ? platformControlCluster : scope.cluster)
  const namespace = platform ? 'kubecube-monitoring' : scope.namespace
  const rulesQuery = useQuery({
    queryKey: ['prometheus-rules', targetCluster, namespace],
    queryFn: () =>
      resourceApi.list(prometheusRuleDefinition, { cluster: targetCluster, namespace }, { pageNum: 1, pageSize: 1000 }, { silent: true }),
    enabled: Boolean(targetCluster && namespace),
  })
  const rules = (rulesQuery.data?.items || []).filter((rule) => rule.metadata.name.toLowerCase().includes(keyword.trim().toLowerCase()))
  const deleteMutation = useMutation({
    mutationFn: (rule: KubeResource) =>
      resourceApi.delete(prometheusRuleDefinition, { cluster: targetCluster, namespace, name: rule.metadata.name }),
    onSuccess: async () => {
      void message.success('告警规则已删除')
      await queryClient.invalidateQueries({ queryKey: ['prometheus-rules', targetCluster, namespace] })
    },
  })
  const createPath = platform ? `/platform/PrometheusRule/${encodeURIComponent(targetCluster)}/create` : '/control/PrometheusRule/create'
  const editPath = (rule: KubeResource) =>
    platform
      ? `/platform/PrometheusRule/${encodeURIComponent(targetCluster)}/${encodeURIComponent(rule.metadata.name)}/edit`
      : `/control/PrometheusRule/${encodeURIComponent(rule.metadata.name)}/edit`
  const columns: TableColumnsType<KubeResource> = [
    {
      title: '规则名称',
      key: 'name',
      minWidth: 220,
      fixed: 'left',
      render: (_value, rule) => (
        <Button type="link" className="!h-auto !p-0" onClick={() => void ctx.router.navigate(`${editPath(rule)}${ctx.router.search}`)}>
          <span className="text-left">
            <strong className="block">{rule.metadata.name}</strong>
            <Typography.Text type="secondary">{formatDate(rule.metadata.creationTimestamp)}</Typography.Text>
          </span>
        </Button>
      ),
    },
    { title: '规则组', key: 'groups', width: 100, render: (_value, rule) => groups(rule).length },
    { title: '规则数量', key: 'rules', width: 100, render: (_value, rule) => ruleCount(rule) },
    {
      title: '告警级别',
      key: 'severity',
      render: (_value, rule) => (
        <Space wrap>
          {severities(rule).map((severity) => (
            <Tag key={severity} color={severity === 'critical' ? 'red' : severity === 'warning' ? 'orange' : 'blue'}>
              {severity}
            </Tag>
          ))}
        </Space>
      ),
    },
    { title: '集群', key: 'cluster', render: () => targetCluster },
    {
      title: '操作',
      key: 'actions',
      width: 160,
      fixed: 'right',
      render: (_value, rule) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => void ctx.router.navigate(`${editPath(rule)}${ctx.router.search}`)}>
            编辑
          </Button>
          <Button
            type="link"
            danger
            size="small"
            onClick={() =>
              Modal.confirm({
                title: '删除告警规则',
                content: `确认删除“${rule.metadata.name}”吗？`,
                okText: '确认删除',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => deleteMutation.mutateAsync(rule),
              })
            }
          >
            删除
          </Button>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={platform ? ['平台治理', '告警管理'] : ['资源控制台', '告警管理']}
        title={platform ? '全局告警规则' : '告警规则'}
        description={`管理 ${namespace || '当前空间'} 中的 PrometheusRule。`}
        actions={
          <>
            {platform ? (
              <Select
                className="min-w-[190px]"
                value={targetCluster || undefined}
                placeholder="选择集群"
                options={clusters.map((item) => ({ label: item.clusterDisplayName || item.clusterName, value: item.clusterName }))}
                onChange={setCluster}
              />
            ) : null}
            <Button icon={<RefreshCw size={14} />} loading={rulesQuery.isFetching} onClick={() => void rulesQuery.refetch()}>
              刷新
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!targetCluster}
              onClick={() => void ctx.router.navigate(`${createPath}${ctx.router.search}`)}
            >
              创建告警规则
            </Button>
          </>
        }
      />
      {rulesQuery.isError ? <Alert className="mb-3" type="error" showIcon message={userFacingError(rulesQuery.error)} /> : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <Input
            className="console-search"
            prefix={<Search size={14} />}
            placeholder="搜索规则名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Typography.Text type="secondary">
            {rules.length} 个规则资源 · {rules.reduce((sum, rule) => sum + ruleCount(rule), 0)} 条规则
          </Typography.Text>
        </div>
        <Table
          rowKey={(rule) => rule.metadata.uid || rule.metadata.name}
          loading={rulesQuery.isLoading}
          columns={columns}
          dataSource={rules}
          scroll={{ x: 850 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{ emptyText: keyword ? '没有匹配的告警规则' : '暂无告警规则' }}
        />
      </section>
    </div>
  )
}

interface EditableRule {
  id: number
  kind: 'alert' | 'record'
  name: string
  expr: string
  duration: string
  severity: string
  mode: 'normal' | 'promql'
  normal: NormalRule
}

interface EditableGroup {
  id: number
  name: string
  interval: string
  rules: EditableRule[]
}

let nextRuleId = 1
function blankRule(): EditableRule {
  return {
    id: nextRuleId++,
    kind: 'alert',
    name: '',
    expr: '',
    duration: '5m',
    severity: 'warning',
    mode: 'normal',
    normal: emptyNormalRule(),
  }
}

function blankGroup(): EditableGroup {
  return { id: nextRuleId++, name: 'availability', interval: '', rules: [blankRule()] }
}

function rulesFromResource(resource: KubeResource): EditableGroup[] {
  const rawGroups = groups(resource)
  return rawGroups.length
    ? rawGroups.map((group) => ({
        id: nextRuleId++,
        name: group.name || '',
        interval: '',
        rules: (group.rules || []).map((raw) => {
          const rule = raw as Record<string, any>
          const normal = parseExtendInfo(rule.annotations?.extendInfo)
          return {
            id: nextRuleId++,
            kind: rule.record ? 'record' : 'alert',
            name: String(rule.alert || rule.record || ''),
            expr: String(rule.expr || ''),
            duration: String(rule.for || ''),
            severity: String(rule.labels?.severity || 'warning'),
            mode: normal ? 'normal' : 'promql',
            normal: normal || emptyNormalRule(),
          }
        }),
      }))
    : [blankGroup()]
}

export function AlertRuleEditorPage({
  ctx,
  platform,
  clusterName,
  instance,
}: {
  ctx: Context
  platform: boolean
  clusterName?: string
  instance?: string
}) {
  const scope = useScopeState()
  const [name, setName] = useState(instance || '')
  const [groupsValue, setGroupsValue] = useState<EditableGroup[]>([blankGroup()])
  const namespace = platform ? 'kubecube-monitoring' : scope.namespace
  const cluster = platform ? clusterName || '' : scope.cluster
  const loaded = useQuery({
    queryKey: ['prometheus-rule', cluster, namespace, instance],
    queryFn: () => resourceApi.get(prometheusRuleDefinition, { cluster, namespace, name: instance || '' }),
    enabled: Boolean(instance && cluster && namespace),
  })
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) throw new Error('请输入合法的规则资源名称')
      if (groupsValue.some((group) => !group.name.trim())) throw new Error('规则组名称不能为空')
      const groups = groupsValue.map((group) => ({
        name: group.name.trim(),
        ...(group.interval.trim() ? { interval: group.interval.trim() } : {}),
        rules: group.rules.map((rule) => {
          const expr = rule.kind === 'alert' && rule.mode === 'normal' ? normalRuleExpression(rule.normal) : rule.expr.trim()
          if (!rule.name.trim() || !expr.trim()) throw new Error(`规则“${rule.name || group.name}”缺少名称或表达式`)
          const annotations =
            rule.kind === 'alert'
              ? {
                  ...(rule.mode === 'normal' ? { extendInfo: JSON.stringify(rule.normal) } : {}),
                }
              : undefined
          return {
            [rule.kind]: rule.name.trim(),
            expr,
            ...(rule.kind === 'alert' ? { for: rule.duration || undefined, labels: { severity: rule.severity } } : {}),
            ...(annotations && Object.keys(annotations).length ? { annotations } : {}),
          }
        }),
      }))
      const spec = { groups }
      if (instance) return resourceApi.patch(prometheusRuleDefinition, { cluster, namespace, name: instance }, { spec }, 'merge')
      return resourceApi.create(
        prometheusRuleDefinition,
        { cluster, namespace },
        {
          apiVersion: 'monitoring.coreos.com/v1',
          kind: 'PrometheusRule',
          metadata: { name, namespace, labels: { 'kubecube.io/owner': 'platform' } },
          spec,
        },
      )
    },
    onSuccess: async () => {
      void message.success(instance ? '告警规则已更新' : '告警规则已创建')
      const base = platform ? '/platform/PrometheusRule/list' : '/control/PrometheusRule/list'
      await ctx.router.navigate(`${base}${ctx.router.search}`)
    },
  })
  useEffect(() => {
    if (!loaded.data) return
    const data = loaded.data
    queueMicrotask(() => {
      setName(data.metadata.name)
      setGroupsValue(rulesFromResource(data))
    })
  }, [loaded.data])

  const updateRule = (groupId: number, ruleId: number, patch: Partial<EditableRule>) => {
    setGroupsValue((current) =>
      current.map((group) =>
        group.id === groupId ? { ...group, rules: group.rules.map((rule) => (rule.id === ruleId ? { ...rule, ...patch } : rule)) } : group,
      ),
    )
  }
  const basePath = platform ? '/platform/PrometheusRule/list' : '/control/PrometheusRule/list'

  return (
    <div>
      <PageHeader
        breadcrumbs={platform ? ['平台治理', '告警管理'] : ['资源控制台', '告警管理']}
        title={instance ? '编辑告警规则' : '创建告警规则'}
        description={`集群：${cluster || '—'} · 空间：${namespace || '—'}`}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(`${basePath}${ctx.router.search}`)}>返回列表</Button>
            <Button icon={<RefreshCw size={14} />} loading={loaded.isFetching} disabled={!instance} onClick={() => void loaded.refetch()}>
              重新加载
            </Button>
            <Button type="primary" loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              保存
            </Button>
          </>
        }
      />
      {loaded.isError || saveMutation.isError ? (
        <Alert className="mb-3" type="error" showIcon message={userFacingError(loaded.error || saveMutation.error)} />
      ) : null}
      <section className="console-panel console-panel-body mb-4">
        <Typography.Text strong>规则资源名称</Typography.Text>
        <Input
          className="mt-2 max-w-[520px]"
          value={name}
          disabled={Boolean(instance)}
          onChange={(event) => setName(event.target.value)}
          placeholder="例如 platform-availability"
        />
      </section>
      {groupsValue.map((group) => (
        <Card
          key={group.id}
          className="mb-4"
          title={`规则组 · ${group.name || '未命名'}`}
          extra={
            <Button
              danger
              disabled={groupsValue.length === 1}
              icon={<Trash2 size={13} />}
              onClick={() => setGroupsValue((current) => current.filter((item) => item.id !== group.id))}
            >
              删除规则组
            </Button>
          }
        >
          <Space wrap className="mb-4">
            <Input
              value={group.name}
              placeholder="规则组名称"
              onChange={(event) =>
                setGroupsValue((current) => current.map((item) => (item.id === group.id ? { ...item, name: event.target.value } : item)))
              }
            />
            <Input
              value={group.interval}
              placeholder="评估间隔，例如 30s"
              onChange={(event) =>
                setGroupsValue((current) =>
                  current.map((item) => (item.id === group.id ? { ...item, interval: event.target.value } : item)),
                )
              }
            />
          </Space>
          <div className="grid gap-3">
            {group.rules.map((rule) => (
              <div key={rule.id} className="console-panel console-panel-body">
                <div className="console-form-grid">
                  <label className="console-form-field">
                    <span>规则类型</span>
                    <Select
                      value={rule.kind}
                      options={[
                        { label: '告警规则', value: 'alert' },
                        { label: '记录规则', value: 'record' },
                      ]}
                      onChange={(value: 'alert' | 'record') => updateRule(group.id, rule.id, { kind: value })}
                    />
                  </label>
                  <label className="console-form-field">
                    <span>{rule.kind === 'alert' ? '告警名称' : '指标名称'}</span>
                    <Input value={rule.name} onChange={(event) => updateRule(group.id, rule.id, { name: event.target.value })} />
                  </label>
                  {rule.kind === 'alert' ? (
                    <>
                      <label className="console-form-field">
                        <span>持续时间</span>
                        <Input
                          value={rule.duration}
                          onChange={(event) => updateRule(group.id, rule.id, { duration: event.target.value })}
                        />
                      </label>
                      <label className="console-form-field">
                        <span>告警级别</span>
                        <Select
                          value={rule.severity}
                          options={['info', 'warning', 'critical'].map((value) => ({ label: value, value }))}
                          onChange={(value) => updateRule(group.id, rule.id, { severity: value })}
                        />
                      </label>
                      <label className="console-form-field">
                        <span>配置方式</span>
                        <Segmented
                          value={rule.mode}
                          options={[
                            { label: '普通模式', value: 'normal' },
                            { label: 'PromQL', value: 'promql' },
                          ]}
                          onChange={(value: string | number) => updateRule(group.id, rule.id, { mode: value as 'normal' | 'promql' })}
                        />
                      </label>
                    </>
                  ) : null}
                </div>
                {rule.kind === 'alert' && rule.mode === 'normal' ? (
                  <div className="mt-4 grid gap-3">
                    <div className="console-form-grid">
                      <label className="console-form-field">
                        <span>维度</span>
                        <Select
                          value={rule.normal.dimension}
                          options={normalDimensions}
                          onChange={(value) => updateRule(group.id, rule.id, { normal: { ...rule.normal, dimension: value } })}
                        />
                      </label>
                      <label className="console-form-field">
                        <span>对象（逗号分隔）</span>
                        <Input
                          value={rule.normal.targets.join(', ')}
                          onChange={(event) =>
                            updateRule(group.id, rule.id, {
                              normal: {
                                ...rule.normal,
                                targets: event.target.value
                                  .split(',')
                                  .map((item) => item.trim())
                                  .filter(Boolean),
                              },
                            })
                          }
                        />
                      </label>
                    </div>
                    {rule.normal.conditions.map((condition, index) => (
                      <div className="grid grid-cols-[minmax(180px,1fr)_90px_minmax(100px,0.5fr)_36px] gap-2" key={index}>
                        <Input
                          value={condition.record}
                          placeholder="指标 record"
                          onChange={(event) =>
                            updateRule(group.id, rule.id, {
                              normal: {
                                ...rule.normal,
                                conditions: rule.normal.conditions.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, record: event.target.value } : item,
                                ),
                              },
                            })
                          }
                        />
                        <Select
                          value={condition.operator}
                          options={normalOperators.map((value) => ({ label: value, value }))}
                          onChange={(value) =>
                            updateRule(group.id, rule.id, {
                              normal: {
                                ...rule.normal,
                                conditions: rule.normal.conditions.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, operator: value } : item,
                                ),
                              },
                            })
                          }
                        />
                        <Input
                          value={condition.value}
                          placeholder="阈值"
                          onChange={(event) =>
                            updateRule(group.id, rule.id, {
                              normal: {
                                ...rule.normal,
                                conditions: rule.normal.conditions.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, value: event.target.value } : item,
                                ),
                              },
                            })
                          }
                        />
                        <Button
                          type="text"
                          danger
                          disabled={rule.normal.conditions.length === 1}
                          onClick={() =>
                            updateRule(group.id, rule.id, {
                              normal: {
                                ...rule.normal,
                                conditions: rule.normal.conditions.filter((_item, itemIndex) => itemIndex !== index),
                              },
                            })
                          }
                        >
                          ×
                        </Button>
                      </div>
                    ))}
                    <Space>
                      <Button
                        icon={<Plus size={13} />}
                        onClick={() =>
                          updateRule(group.id, rule.id, {
                            normal: { ...rule.normal, conditions: [...rule.normal.conditions, { record: '', operator: '>', value: '' }] },
                          })
                        }
                      >
                        添加条件
                      </Button>
                      <Typography.Text type="secondary">{normalRuleExpression(rule.normal) || '尚未生成表达式'}</Typography.Text>
                    </Space>
                  </div>
                ) : (
                  <label className="console-form-field mt-4">
                    <span>PromQL 表达式</span>
                    <Input.TextArea
                      rows={4}
                      value={rule.expr}
                      className="!font-[var(--font-num)]"
                      onChange={(event) => updateRule(group.id, rule.id, { expr: event.target.value })}
                    />
                  </label>
                )}
                <div className="mt-3 flex justify-end">
                  <Button
                    type="text"
                    danger
                    disabled={group.rules.length === 1}
                    icon={<Trash2 size={13} />}
                    onClick={() =>
                      setGroupsValue((current) =>
                        current.map((item) =>
                          item.id === group.id ? { ...item, rules: item.rules.filter((entry) => entry.id !== rule.id) } : item,
                        ),
                      )
                    }
                  >
                    移除规则
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <Button
            className="mt-3 w-full border-dashed"
            icon={<Plus size={13} />}
            onClick={() =>
              setGroupsValue((current) =>
                current.map((item) => (item.id === group.id ? { ...item, rules: [...item.rules, blankRule()] } : item)),
              )
            }
          >
            添加规则
          </Button>
        </Card>
      ))}
      <Button
        className="mb-6 w-full border-dashed"
        icon={<Plus size={13} />}
        onClick={() => setGroupsValue((current) => [...current, blankGroup()])}
      >
        添加规则组
      </Button>
    </div>
  )
}
