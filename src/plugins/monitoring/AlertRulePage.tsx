import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Collapse, Input, Modal, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { clusterApi } from '@/api/cluster'
import { clusterTargetOption } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, toneTagColor } from '@/shell/components/feedback.tsx'
import { Field, FieldGrid, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { normalDimensions, normalOperators, normalRuleExpression } from '@/domain/alert-rule'
import { alertNamespace, alertNamespaceHint, projectNamespaceOf } from '@/domain/alert-namespace'
import { statusLabel } from '@/domain/status-label'
import {
  blankGroup,
  blankRule,
  prometheusRuleSpec,
  ruleGroupsFromResource,
  type EditableGroup,
  type EditableRule,
  type RuleKeyValue,
} from '@/domain/prometheus-rule'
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

/**
 * Edits the label/annotation pairs the rule carries beyond the fields the form
 * owns. The textarea keeps one `key=value` per line, which is the shape the
 * old Vue editor used and the one users paste from a runbook.
 */
function RuleKeyValueField({ label, rows, onChange }: { label: string; rows: RuleKeyValue[]; onChange: (rows: RuleKeyValue[]) => void }) {
  const text = rows.map((row) => `${row.key}=${row.value}`).join('\n')
  return (
    <Field label={label}>
      <Input.TextArea
        rows={3}
        value={text}
        className="font-mono"
        onChange={(event) =>
          onChange(
            event.target.value
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const index = line.indexOf('=')
                if (index < 0) return { key: line, value: '' }
                return { key: line.slice(0, index).trim(), value: line.slice(index + 1).trim() }
              }),
          )
        }
      />
    </Field>
  )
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
  // A rule belongs to the project, not to the space being viewed: reading it
  // from the selected space showed an empty list from one space and the rules
  // from another, in the same project.
  const project = scope.projects.find((item) => item.metadata.name === scope.project)
  const namespace = alertNamespace({ platform, projectNamespace: projectNamespaceOf(project), namespace: scope.namespace })
  const rulesQuery = useQuery({
    queryKey: ['prometheus-rules', targetCluster, namespace],
    queryFn: () =>
      resourceApi.list(prometheusRuleDefinition, { cluster: targetCluster, namespace }, { pageNum: 1, pageSize: 1000 }, { silent: true }),
    enabled: Boolean(targetCluster && namespace),
  })
  const term = keyword.trim()
  const rules = (rulesQuery.data?.items || []).filter((rule) => rule.metadata.name.toLowerCase().includes(term.toLowerCase()))
  const failedWithoutData = rulesQuery.isError && !rulesQuery.data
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
            <Tag key={severity} color={toneTagColor(severity === 'critical' ? 'danger' : severity === 'warning' ? 'warning' : 'info')}>
              {statusLabel(severity)}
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
        description={alertNamespaceHint(namespace || '当前空间', platform)}
        actions={
          <>
            {platform ? (
              <Select
                className="min-w-[190px]"
                value={targetCluster || undefined}
                placeholder="选择集群"
                options={clusters.map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
                onChange={setCluster}
                popupMatchSelectWidth={false}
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
      {rulesQuery.isError && rulesQuery.data ? (
        <div className="mb-3">
          <ErrorState
            title="告警规则读取失败，当前仍显示上次成功加载的数据。"
            description={userFacingError(rulesQuery.error)}
            onRetry={() => void rulesQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="w-[min(320px,48vw)]">
              <Input
                prefix={<Search size={14} />}
                placeholder="搜索规则名称"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            <Typography.Text type="secondary">
              {rules.length} 个规则资源 · {rules.reduce((sum, rule) => sum + ruleCount(rule), 0)} 条规则
            </Typography.Text>
          }
        />
        <Table
          rowKey={(rule) => rule.metadata.uid || rule.metadata.name}
          loading={rulesQuery.isLoading}
          columns={columns}
          dataSource={rules}
          scroll={{ x: 850 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{
            emptyText: failedWithoutData ? (
              <ErrorState
                title="告警规则加载失败"
                description={userFacingError(rulesQuery.error)}
                onRetry={() => void rulesQuery.refetch()}
              />
            ) : term ? (
              <EmptyState
                text="没有匹配的告警规则"
                hint={`未找到与“${term}”匹配的规则名称。`}
                action={<Button onClick={() => setKeyword('')}>清空筛选</Button>}
              />
            ) : (
              <EmptyState text="暂无告警规则" hint={targetCluster ? '创建告警规则后，可在此管理规则组。' : '请先选择集群与项目。'} />
            ),
          }}
        />
      </Panel>
    </div>
  )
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
  // A rule belongs to the project, not to the space being viewed: reading it
  // from the selected space showed an empty list from one space and the rules
  // from another, in the same project.
  const project = scope.projects.find((item) => item.metadata.name === scope.project)
  const namespace = alertNamespace({ platform, projectNamespace: projectNamespaceOf(project), namespace: scope.namespace })
  const cluster = platform ? clusterName || '' : scope.cluster
  const loaded = useQuery({
    queryKey: ['prometheus-rule', cluster, namespace, instance],
    queryFn: () => resourceApi.get(prometheusRuleDefinition, { cluster, namespace, name: instance || '' }),
    enabled: Boolean(instance && cluster && namespace),
  })
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) throw new Error('请输入合法的规则资源名称')
      // The editor model owns the round trip: a group's interval, a rule's
      // extra labels/annotations and its scope/operation all come back exactly
      // as they were read, so saving an untouched rule is a no-op.
      const spec = prometheusRuleSpec(groupsValue)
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
      setGroupsValue(ruleGroupsFromResource(data))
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
      <Panel className="mb-4">
        <PanelBody>
          <Field label="规则资源名称">
            <Input
              className="max-w-[520px]"
              value={name}
              disabled={Boolean(instance)}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如 platform-availability"
            />
          </Field>
        </PanelBody>
      </Panel>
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
          <FieldGrid className="mb-4">
            <Field label="规则组名称">
              <Input
                value={group.name}
                placeholder="规则组名称"
                onChange={(event) =>
                  setGroupsValue((current) => current.map((item) => (item.id === group.id ? { ...item, name: event.target.value } : item)))
                }
              />
            </Field>
            <Field label="评估间隔">
              <Input
                value={group.interval}
                placeholder="例如 30s"
                onChange={(event) =>
                  setGroupsValue((current) =>
                    current.map((item) => (item.id === group.id ? { ...item, interval: event.target.value } : item)),
                  )
                }
              />
            </Field>
          </FieldGrid>
          <div className="grid gap-3">
            {group.rules.map((rule) => (
              <Panel key={rule.id}>
                <PanelBody>
                  <FieldGrid>
                    <Field label="规则类型">
                      <Select
                        value={rule.kind}
                        options={[
                          { label: '告警规则', value: 'alert' },
                          { label: '记录规则', value: 'record' },
                        ]}
                        onChange={(value: 'alert' | 'record') => updateRule(group.id, rule.id, { kind: value })}
                      />
                    </Field>
                    <Field label={rule.kind === 'alert' ? '告警名称' : '指标名称'}>
                      <Input value={rule.name} onChange={(event) => updateRule(group.id, rule.id, { name: event.target.value })} />
                    </Field>
                    {rule.kind === 'alert' ? (
                      <>
                        <Field label="持续时间">
                          <Input
                            value={rule.duration}
                            onChange={(event) => updateRule(group.id, rule.id, { duration: event.target.value })}
                          />
                        </Field>
                        <Field label="告警级别">
                          <Select
                            value={rule.severity}
                            options={['info', 'warning', 'critical'].map((value) => ({ label: statusLabel(value), value }))}
                            onChange={(value) => updateRule(group.id, rule.id, { severity: value })}
                          />
                        </Field>
                        <Field label="配置方式">
                          <Segmented
                            value={rule.mode}
                            options={[
                              { label: '普通模式', value: 'normal' },
                              { label: 'PromQL', value: 'promql' },
                            ]}
                            onChange={(value: string | number) => updateRule(group.id, rule.id, { mode: value as 'normal' | 'promql' })}
                          />
                        </Field>
                      </>
                    ) : null}
                  </FieldGrid>
                  {rule.kind === 'alert' && rule.mode === 'normal' ? (
                    <div className="mt-4 grid gap-3">
                      <FieldGrid>
                        <Field label="维度">
                          <Select
                            value={rule.normal.dimension}
                            options={normalDimensions}
                            onChange={(value) => updateRule(group.id, rule.id, { normal: { ...rule.normal, dimension: value } })}
                          />
                        </Field>
                        <Field label="对象（逗号分隔）">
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
                        </Field>
                        {rule.normal.dimension === 'workload' ? (
                          <Field label="工作负载类型">
                            <Select
                              value={rule.normal.scope || 'deployment'}
                              options={[
                                { label: 'Deployment', value: 'deployment' },
                                { label: 'StatefulSet', value: 'statefulset' },
                              ]}
                              onChange={(value) => updateRule(group.id, rule.id, { normal: { ...rule.normal, scope: value } })}
                            />
                          </Field>
                        ) : null}
                        <Field label="条件关系">
                          <Segmented
                            value={rule.normal.operation}
                            options={[
                              { label: '满足任意', value: 'or' },
                              { label: '满足所有', value: 'and' },
                            ]}
                            onChange={(value: string | number) =>
                              updateRule(group.id, rule.id, { normal: { ...rule.normal, operation: value as 'and' | 'or' } })
                            }
                          />
                        </Field>
                      </FieldGrid>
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
                    <Field label="PromQL 表达式" className="mt-4">
                      <Input.TextArea
                        rows={4}
                        value={rule.expr}
                        className="font-mono"
                        onChange={(event) => updateRule(group.id, rule.id, { expr: event.target.value })}
                      />
                    </Field>
                  )}
                  <Collapse
                    size="small"
                    className="mt-4"
                    items={[
                      {
                        key: 'details',
                        label: '告警说明与额外标签（可选）',
                        children: (
                          <>
                            {rule.kind === 'alert' ? (
                              <>
                                <FieldGrid>
                                  <Field label="摘要 summary">
                                    <Input
                                      value={rule.summary}
                                      placeholder="例如 {{ $labels.instance }} CPU 过高"
                                      onChange={(event) => updateRule(group.id, rule.id, { summary: event.target.value })}
                                    />
                                  </Field>
                                  <Field label="Runbook URL">
                                    <Input
                                      value={rule.runbookUrl}
                                      placeholder="https://…"
                                      onChange={(event) => updateRule(group.id, rule.id, { runbookUrl: event.target.value })}
                                    />
                                  </Field>
                                </FieldGrid>
                                <Field label="描述 description">
                                  <Input.TextArea
                                    rows={2}
                                    value={rule.description}
                                    onChange={(event) => updateRule(group.id, rule.id, { description: event.target.value })}
                                  />
                                </Field>
                              </>
                            ) : null}
                            <FieldGrid>
                              <RuleKeyValueField
                                label="额外 Labels（每行 key=value）"
                                rows={rule.labels}
                                onChange={(labels) => updateRule(group.id, rule.id, { labels })}
                              />
                              <RuleKeyValueField
                                label="额外 Annotations（每行 key=value）"
                                rows={rule.annotations}
                                onChange={(annotations) => updateRule(group.id, rule.id, { annotations })}
                              />
                            </FieldGrid>
                          </>
                        ),
                      },
                    ]}
                  />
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
                </PanelBody>
              </Panel>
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
