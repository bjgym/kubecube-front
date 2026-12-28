import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Input, Modal, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, LoadingState, toneTagColor } from '@/shell/components/feedback.tsx'
import { Field, FieldGrid, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { normalDimensions, normalOperators, normalRuleExpression } from '@/domain/alert-rule'
import { statusLabel } from '@/domain/status-label'
import {
  blankGroup,
  blankRule,
  changedRuleGroups,
  manualRuleExpression,
  prometheusRuleSpec,
  ruleGroupsFromResource,
  type EditableGroup,
  type EditableRule,
  type RuleKeyValue,
} from '@/domain/prometheus-rule'
import { AlertScope, AlertDeleteDialog, AlertListFailure, CompactAlertRow, type AlertTarget } from './AlertScope'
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
function RuleKeyValueField({
  label,
  rows,
  raw,
  onChange,
}: {
  label: string
  rows: RuleKeyValue[]
  raw?: string
  onChange: (value: string) => void
}) {
  const text = raw ?? rows.map((row) => row.key + '=' + row.value).join('\n')
  return (
    <Field label={label}>
      <Input.TextArea rows={3} aria-label={label} value={text} className="font-mono" onChange={(event) => onChange(event.target.value)} />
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

function SeverityTags({ rule, compact = false }: { rule: KubeResource; compact?: boolean }) {
  const msg = useMessage()

  const levels = severities(rule)
  if (!levels.length) return compact ? null : <span className="text-ink-weak">—</span>
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      {levels.map((severity) => (
        <Tag
          key={severity}
          className="max-w-full !whitespace-normal [overflow-wrap:anywhere]"
          color={toneTagColor(severity === 'critical' ? 'danger' : severity === 'warning' ? 'warning' : 'info')}
        >
          {severity === 'none' ? msg('无级别') : statusLabel(severity)}
        </Tag>
      ))}
    </div>
  )
}

export function AlertRuleListPage({ ctx, platform }: { ctx: Context; platform: boolean }) {
  return <AlertScope platform={platform}>{(target) => <AlertRuleList ctx={ctx} platform={platform} target={target} />}</AlertScope>
}

function AlertRuleList({ ctx, platform, target }: { ctx: Context; platform: boolean; target: AlertTarget }) {
  const msg = useMessage()

  const { cluster: targetCluster, namespace, refreshing } = target
  const compact = useCompactLayout(800)
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<KubeResource>()
  const [keyword, setKeyword] = useState('')
  const rulesQuery = useQuery({
    queryKey: ['prometheus-rules', targetCluster, namespace],
    queryFn: () =>
      resourceApi.list(prometheusRuleDefinition, { cluster: targetCluster, namespace }, { pageNum: 1, pageSize: 1000 }, { silent: true }),
    enabled: Boolean(targetCluster && namespace) && !refreshing,
  })
  const term = keyword.trim()
  const rules = (rulesQuery.data?.items || []).filter((rule) => rule.metadata.name.toLowerCase().includes(term.toLowerCase()))
  const failedWithoutData = rulesQuery.isError && !rulesQuery.data
  const deleteMutation = useMutation({
    mutationFn: (rule: KubeResource) =>
      resourceApi.delete(prometheusRuleDefinition, { cluster: targetCluster, namespace, name: rule.metadata.name }),
    onSuccess: async (_result, rule) => {
      queryClient.removeQueries({ queryKey: ['prometheus-rule', targetCluster, namespace, rule.metadata.name] })
      await queryClient.invalidateQueries({ queryKey: ['prometheus-rules', targetCluster, namespace] })
    },
  })
  const createPath = platform ? `/platform/PrometheusRule/${encodeURIComponent(targetCluster)}/create` : '/control/PrometheusRule/create'
  const editPath = (rule: KubeResource) =>
    platform
      ? `/platform/PrometheusRule/${encodeURIComponent(targetCluster)}/${encodeURIComponent(rule.metadata.name)}/edit`
      : `/control/PrometheusRule/${encodeURIComponent(rule.metadata.name)}/edit`
  const edit = (rule: KubeResource) => void ctx.router.navigate(`${editPath(rule)}${ctx.router.search}`)
  const create = () => void ctx.router.navigate(`${createPath}${ctx.router.search}`)
  const columns: TableColumnsType<KubeResource> = compact
    ? [
        {
          key: 'summary',
          render: (_value, rule) => (
            <CompactAlertRow name={rule.metadata.name} disabled={refreshing} onEdit={() => edit(rule)} onDelete={() => setDeleting(rule)}>
              <div className="flex flex-wrap items-center gap-2">
                <SeverityTags rule={rule} compact />
                <span>
                  {groups(rule).length} {msg('个规则组 ·')} {ruleCount(rule)} {msg('条规则')}
                </span>
              </div>
              {rule.metadata.creationTimestamp ? (
                <span className="text-xs text-ink-weak">{formatDate(rule.metadata.creationTimestamp)}</span>
              ) : null}
            </CompactAlertRow>
          ),
        },
      ]
    : [
        {
          title: msg('规则名称'),
          key: 'name',
          render: (_value, rule) => (
            <Button type="link" className="max-w-full !h-auto !p-0 !whitespace-normal" disabled={refreshing} onClick={() => edit(rule)}>
              <span className="min-w-0 text-left [overflow-wrap:anywhere]">
                <strong className="block">{rule.metadata.name}</strong>
                {rule.metadata.creationTimestamp ? (
                  <Typography.Text type="secondary">{formatDate(rule.metadata.creationTimestamp)}</Typography.Text>
                ) : null}
              </span>
            </Button>
          ),
        },
        { title: msg('规则组'), key: 'groups', width: 80, render: (_value, rule) => groups(rule).length },
        { title: msg('规则数量'), key: 'rules', width: 92, render: (_value, rule) => ruleCount(rule) },
        { title: msg('告警级别'), key: 'severity', width: '17%', render: (_value, rule) => <SeverityTags rule={rule} /> },
        { title: msg('集群'), key: 'cluster', width: '17%', className: '[overflow-wrap:anywhere]', render: () => targetCluster },
        {
          title: msg('操作'),
          key: 'actions',
          width: 124,
          render: (_value, rule) => (
            <Space size={0}>
              <Button type="link" size="small" disabled={refreshing} onClick={() => edit(rule)}>
                {msg('编辑')}
              </Button>
              <Button type="link" danger size="small" disabled={refreshing} onClick={() => setDeleting(rule)}>
                {msg('删除')}
              </Button>
            </Space>
          ),
        },
      ]

  return (
    <div>
      <PageHeader
        breadcrumbs={platform ? [msg('平台治理'), msg('告警管理')] : [msg('资源控制台'), msg('告警管理')]}
        title={platform ? msg('全局告警规则') : msg('告警规则')}
        description={target.description}
        actions={
          <>
            {target.clusterSelector}
            <Button
              icon={<RefreshCw size={14} />}
              disabled={!targetCluster || refreshing}
              loading={rulesQuery.isFetching}
              onClick={() => void rulesQuery.refetch()}
            >
              {msg('刷新')}
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!targetCluster || refreshing || rulesQuery.isLoading}
              onClick={create}
            >
              {msg('创建告警规则')}
            </Button>
          </>
        }
      />
      {rulesQuery.isError && rulesQuery.data ? (
        <div className="mb-3">
          <ErrorState
            title={msg('告警规则读取失败，当前仍显示上次成功加载的数据。')}
            description={userFacingError(rulesQuery.error)}
            onRetry={() => void rulesQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="w-80 max-w-full">
              <Input
                prefix={<Search size={14} />}
                placeholder={msg('搜索规则名称')}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            failedWithoutData ? null : (
              <Typography.Text type="secondary">
                {rules.length} {msg('个规则资源 ·')} {rules.reduce((sum, rule) => sum + ruleCount(rule), 0)} {msg('条规则')}
              </Typography.Text>
            )
          }
        />
        <Table
          rowKey={(rule) => rule.metadata.uid || rule.metadata.name}
          loading={rulesQuery.isLoading}
          columns={columns}
          dataSource={rules}
          tableLayout="fixed"
          showHeader={!compact && rules.length > 0}
          pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact, showSizeChanger: false }}
          locale={{
            emptyText: failedWithoutData ? (
              <AlertListFailure
                title={msg('告警规则加载失败')}
                description={
                  record(rulesQuery.error).status === 403
                    ? msg('无权查看此范围，请联系管理员授予查看告警规则的权限，或切换有权限的集群。')
                    : userFacingError(rulesQuery.error)
                }
                onRetry={() => void rulesQuery.refetch()}
              />
            ) : term ? (
              <EmptyState
                text={msg('没有匹配的告警规则')}
                hint={msg('未找到与“{{0}}”匹配的规则名称。', term)}
                action={<Button onClick={() => setKeyword('')}>{msg('清空筛选')}</Button>}
              />
            ) : (
              <EmptyState
                text={msg('暂无告警规则')}
                hint={targetCluster ? msg('创建告警规则后，可在此管理规则组。') : msg('请先选择集群与项目。')}
                action={
                  targetCluster && !rulesQuery.isLoading ? (
                    <Button onClick={create} disabled={refreshing}>
                      {msg('创建第一条规则')}
                    </Button>
                  ) : null
                }
              />
            ),
          }}
        />
      </Panel>
      <AlertDeleteDialog
        title={msg('删除告警规则')}
        target={target}
        name={deleting?.metadata.name}
        pending={deleteMutation.isPending}
        onCancel={() => setDeleting(undefined)}
        onConfirm={() => {
          if (deleting)
            deleteMutation.mutate(deleting, {
              onSuccess: () => {
                void message.success(msg('告警规则已删除'))
                setDeleting(undefined)
              },
            })
        }}
      />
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
  return (
    <AlertScope platform={platform} clusterName={clusterName}>
      {(target) => <AlertRuleEditor key={instance} ctx={ctx} platform={platform} target={target} instance={instance} />}
    </AlertScope>
  )
}

function AlertRuleEditor({ ctx, platform, target, instance }: { ctx: Context; platform: boolean; target: AlertTarget; instance?: string }) {
  const msg = useMessage()

  const { cluster, namespace, refreshing } = target
  const compact = useCompactLayout(500)
  const queryClient = useQueryClient()
  const [name, setName] = useState(instance || '')
  const [draft, setDraft] = useState<EditableGroup[]>()
  const [confirmReload, setConfirmReload] = useState(false)
  const [removed, setRemoved] = useState<{ index: number; group: EditableGroup; rule?: EditableRule }>()
  const loaded = useQuery({
    queryKey: ['prometheus-rule', cluster, namespace, instance],
    queryFn: async () => {
      const item = await resourceApi.get(prometheusRuleDefinition, { cluster, namespace, name: instance || '' })
      if (item?.metadata?.name !== instance || !Array.isArray(record(item.spec).groups))
        throw new Error(msg('未能读取完整规则组，请重新加载后再修改。'))
      return item
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: 'always',
    enabled: Boolean(instance && cluster && namespace) && !refreshing,
  })
  const initial = useMemo(() => (loaded.data ? ruleGroupsFromResource(loaded.data) : [blankGroup()]), [loaded.data])
  const groupsValue = draft ?? initial
  const changes = changedRuleGroups(initial, groupsValue)
  const setGroupsValue = (update: (current: EditableGroup[]) => EditableGroup[]) => setDraft((current) => update(current ?? initial))
  const reload = async () => {
    const result = await loaded.refetch()
    if (result.isSuccess) {
      setDraft(undefined)
      setRemoved(undefined)
    }
  }
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (refreshing || (instance && (!loaded.data || loaded.isFetching || loaded.isError))) throw new Error(msg('请先完成规则读取'))
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) throw new Error(msg('请输入合法的规则资源名称'))
      // The editor model owns the round trip: a group's interval, a rule's
      // extra labels/annotations and its scope/operation all come back exactly
      // as they were read, so saving an untouched rule is a no-op.
      const spec = prometheusRuleSpec(groupsValue)
      if (instance)
        return resourceApi.patch(
          prometheusRuleDefinition,
          { cluster, namespace, name: instance },
          {
            ...(loaded.data?.metadata.resourceVersion ? { metadata: { resourceVersion: loaded.data.metadata.resourceVersion } } : {}),
            spec,
          },
          'merge',
        )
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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['prometheus-rules', cluster, namespace] }),
        queryClient.invalidateQueries({ queryKey: ['prometheus-rule', cluster, namespace, name], refetchType: 'none' }),
      ])
    },
  })
  if (instance && !loaded.data) {
    return loaded.isError ? (
      <ErrorState title={msg('告警规则加载失败')} description={userFacingError(loaded.error)} onRetry={() => void reload()} />
    ) : (
      <LoadingState text={msg('正在加载告警规则')} />
    )
  }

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
        breadcrumbs={platform ? [msg('平台治理'), msg('告警管理')] : [msg('资源控制台'), msg('告警管理')]}
        title={instance ? msg('编辑告警规则') : msg('创建告警规则')}
        description={target.description}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(`${basePath}${ctx.router.search}`)}>{msg('返回列表')}</Button>
            {instance ? (
              <Button
                icon={<RefreshCw size={14} />}
                loading={loaded.isFetching}
                disabled={refreshing || saveMutation.isPending || loaded.isFetching}
                onClick={() => (changes.length ? setConfirmReload(true) : void reload())}
              >
                {msg('重新加载')}
              </Button>
            ) : null}
            <Button
              type="primary"
              loading={saveMutation.isPending}
              disabled={refreshing || loaded.isFetching || loaded.isError}
              onClick={() =>
                saveMutation.mutate(undefined, {
                  // Only the mounted editor may leave the page when its request completes.
                  onSuccess: () => {
                    if (!platform && ctx.scope.list().loading) return
                    void message.success(instance ? msg('告警规则已更新') : msg('告警规则已创建'))
                    void ctx.router.navigate(`${basePath}${ctx.router.search}`)
                  },
                })
              }
            >
              {msg('保存')}
            </Button>
          </>
        }
      />
      {loaded.isError || saveMutation.isError ? (
        <Alert className="!mb-3" type="error" showIcon title={userFacingError(loaded.error || saveMutation.error)} />
      ) : null}
      <Modal
        open={confirmReload}
        title={msg('重新加载会放弃下列未保存的修改')}
        okText={msg('放弃修改并重新加载')}
        cancelText={msg('继续编辑')}
        onCancel={() => setConfirmReload(false)}
        onOk={() => {
          setConfirmReload(false)
          void reload()
        }}
      >
        {changes.map((change, index) => (
          <p key={index}>{change}</p>
        ))}
      </Modal>
      <div inert={refreshing || loaded.isFetching || loaded.isError || saveMutation.isPending}>
        {removed && (
          <Alert
            className="mb-3"
            type="info"
            message={
              msg('已移除') +
              (removed.rule ? msg('规则') + ' ' + (removed.rule.name || msg('未命名')) : msg('规则组') + ' ' + removed.group.name)
            }
            action={
              <Button
                onClick={() => {
                  const { group, rule, index } = removed
                  setGroupsValue((current) => {
                    if (!rule) return [...current.slice(0, index), group, ...current.slice(index)]
                    return current.map((item) =>
                      item.id === group.id ? { ...item, rules: [...item.rules.slice(0, index), rule, ...item.rules.slice(index)] } : item,
                    )
                  })
                  setRemoved(undefined)
                }}
              >
                {msg('撤销移除')}
              </Button>
            }
          />
        )}

        <Panel className="mb-4">
          <PanelBody>
            <Field label={msg('规则资源名称')}>
              <Input
                className="max-w-[520px]"
                value={name}
                disabled={Boolean(instance)}
                onChange={(event) => setName(event.target.value)}
                placeholder={msg('例如 platform-availability')}
              />
            </Field>
          </PanelBody>
        </Panel>
        {groupsValue.map((group) => (
          <Panel key={group.id} className="mb-4">
            <PanelToolbar
              start={
                <strong className="[overflow-wrap:anywhere]">
                  {msg('规则组 ·')} {group.name || msg('未命名')}
                </strong>
              }
              end={
                <Button
                  danger
                  aria-label={msg('删除规则组')}
                  disabled={groupsValue.length === 1}
                  icon={<Trash2 size={13} />}
                  onClick={() => {
                    setRemoved({ index: groupsValue.indexOf(group), group })
                    setGroupsValue((current) => current.filter((item) => item.id !== group.id))
                  }}
                >
                  {compact ? null : msg('删除规则组')}
                </Button>
              }
            />
            <PanelBody>
              <FieldGrid className="mb-4">
                <Field label={msg('规则组名称')}>
                  <Input
                    value={group.name}
                    placeholder={msg('规则组名称')}
                    onChange={(event) =>
                      setGroupsValue((current) =>
                        current.map((item) => (item.id === group.id ? { ...item, name: event.target.value } : item)),
                      )
                    }
                  />
                </Field>
                <Field label={msg('评估间隔')}>
                  <Input
                    value={group.interval}
                    placeholder={msg('例如 30s')}
                    onChange={(event) =>
                      setGroupsValue((current) =>
                        current.map((item) => (item.id === group.id ? { ...item, interval: event.target.value } : item)),
                      )
                    }
                  />
                </Field>
              </FieldGrid>
              <div className="grid grid-cols-1 gap-3">
                {group.rules.map((rule) => (
                  <section key={rule.id} className="min-w-0 border-t border-line-soft pt-4">
                    <FieldGrid>
                      <Field label={msg('规则类型')}>
                        <Select
                          value={rule.kind}
                          options={[
                            { label: msg('告警规则'), value: 'alert' },
                            { label: msg('记录规则'), value: 'record' },
                          ]}
                          onChange={(value: 'alert' | 'record') =>
                            updateRule(group.id, rule.id, {
                              kind: value,
                              ...(value === 'record' ? { expr: manualRuleExpression(rule) } : {}),
                            })
                          }
                        />
                      </Field>
                      <Field label={rule.kind === 'alert' ? msg('告警名称') : msg('指标名称')}>
                        <Input
                          aria-label={rule.kind === 'alert' ? msg('告警名称') : msg('指标名称')}
                          value={rule.name}
                          onChange={(event) => updateRule(group.id, rule.id, { name: event.target.value })}
                        />
                      </Field>
                      {rule.kind === 'alert' ? (
                        <>
                          <Field label={msg('持续时间')}>
                            <Input
                              value={rule.duration}
                              onChange={(event) => updateRule(group.id, rule.id, { duration: event.target.value })}
                            />
                          </Field>
                          <Field label={msg('告警级别')}>
                            <Select
                              value={rule.severity}
                              options={['info', 'warning', 'critical'].map((value) => ({ label: statusLabel(value), value }))}
                              onChange={(value) => updateRule(group.id, rule.id, { severity: value })}
                            />
                          </Field>
                          <Field label={msg('配置方式')}>
                            <Segmented
                              value={rule.mode}
                              options={[
                                { label: msg('普通模式'), value: 'normal' },
                                { label: 'PromQL', value: 'promql' },
                              ]}
                              onChange={(value) =>
                                updateRule(group.id, rule.id, {
                                  mode: value as 'normal' | 'promql',
                                  ...(value === 'promql' ? { expr: manualRuleExpression(rule) } : {}),
                                })
                              }
                            />
                          </Field>
                        </>
                      ) : null}
                    </FieldGrid>
                    <div className="mt-2 text-sm break-all">
                      <div>
                        {msg('保存表达式 ·')}{' '}
                        {rule.kind === 'alert' && rule.mode === 'normal'
                          ? normalRuleExpression(rule.normal) || msg('请填写普通条件')
                          : rule.expr || msg('请输入 PromQL')}
                      </div>
                      {rule.kind === 'alert' && (
                        <Typography.Text type="secondary">
                          {msg('切换至')}
                          {rule.mode === 'normal' ? ' PromQL' : msg('普通模式')}
                          {msg('将采用')}{' '}
                          {rule.mode === 'normal'
                            ? manualRuleExpression(rule) || msg('空表达式')
                            : normalRuleExpression(rule.normal) || msg('尚无普通条件')}
                          {msg('。两份草稿保留至保存。')}
                        </Typography.Text>
                      )}
                    </div>
                    {rule.kind === 'alert' && rule.mode === 'normal' ? (
                      <div className="mt-4 grid grid-cols-1 gap-3">
                        <FieldGrid>
                          <Field label={msg('维度')}>
                            <Select
                              value={rule.normal.dimension}
                              options={normalDimensions}
                              onChange={(value) => updateRule(group.id, rule.id, { normal: { ...rule.normal, dimension: value } })}
                            />
                          </Field>
                          <Field label={msg('对象（逗号分隔）')}>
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
                            <Field label={msg('工作负载类型')}>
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
                          <Field label={msg('条件关系')}>
                            <Segmented
                              value={rule.normal.operation}
                              options={[
                                { label: msg('满足任意'), value: 'or' },
                                { label: msg('满足所有'), value: 'and' },
                              ]}
                              onChange={(value: string | number) =>
                                updateRule(group.id, rule.id, { normal: { ...rule.normal, operation: value as 'and' | 'or' } })
                              }
                            />
                          </Field>
                        </FieldGrid>
                        {rule.normal.conditions.map((condition, index) => (
                          <div
                            className={
                              compact
                                ? 'grid grid-cols-[68px_minmax(0,1fr)_32px] gap-2'
                                : 'grid grid-cols-[minmax(180px,1fr)_90px_minmax(100px,0.5fr)_36px] gap-2'
                            }
                            key={index}
                          >
                            <Input
                              className={compact ? 'col-span-full' : undefined}
                              aria-label={msg('指标 {{0}}', index + 1)}
                              value={condition.record}
                              placeholder={msg('指标 record')}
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
                              aria-label={msg('运算符 {{0}}', index + 1)}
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
                              aria-label={msg('阈值 {{0}}', index + 1)}
                              value={condition.value}
                              placeholder={msg('阈值')}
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
                              aria-label={msg('移除条件 {{0}}', index + 1)}
                              icon={<X size={14} />}
                              disabled={rule.normal.conditions.length === 1}
                              onClick={() =>
                                updateRule(group.id, rule.id, {
                                  normal: {
                                    ...rule.normal,
                                    conditions: rule.normal.conditions.filter((_item, itemIndex) => itemIndex !== index),
                                  },
                                })
                              }
                            />
                          </div>
                        ))}
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Button
                            icon={<Plus size={13} />}
                            onClick={() =>
                              updateRule(group.id, rule.id, {
                                normal: {
                                  ...rule.normal,
                                  conditions: [...rule.normal.conditions, { record: '', operator: '>', value: '' }],
                                },
                              })
                            }
                          >
                            {msg('添加条件')}
                          </Button>
                          <Typography.Text type="secondary" className="min-w-0 [overflow-wrap:anywhere]">
                            {normalRuleExpression(rule.normal) || msg('尚未生成表达式')}
                          </Typography.Text>
                        </div>
                      </div>
                    ) : (
                      <Field label={msg('PromQL 表达式')} className="mt-4">
                        <Input.TextArea
                          rows={4}
                          value={rule.expr}
                          className="font-mono"
                          aria-label={msg('PromQL 表达式')}
                          onChange={(event) => updateRule(group.id, rule.id, { expr: event.target.value, manualEdited: true })}
                        />
                      </Field>
                    )}
                    <Collapse
                      size="small"
                      className="!mt-4"
                      items={[
                        {
                          key: 'details',
                          label: msg('告警说明与额外标签（可选）'),
                          children: (
                            <div className="grid grid-cols-1 gap-3">
                              {rule.kind === 'alert' ? (
                                <>
                                  <FieldGrid>
                                    <Field label={msg('摘要 summary')}>
                                      <Input
                                        value={rule.summary}
                                        placeholder={msg('例如 {{ $labels.instance }} CPU 过高')}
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
                                  <Field label={msg('描述 description')}>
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
                                  label={msg('额外 Labels（每行 key=value）')}
                                  rows={rule.labels}
                                  raw={rule.labelsText}
                                  onChange={(labelsText) => updateRule(group.id, rule.id, { labelsText })}
                                />
                                <RuleKeyValueField
                                  label={msg('额外 Annotations（每行 key=value）')}
                                  rows={rule.annotations}
                                  raw={rule.annotationsText}
                                  onChange={(annotationsText) => updateRule(group.id, rule.id, { annotationsText })}
                                />
                              </FieldGrid>
                            </div>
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
                        onClick={() => {
                          setRemoved({ group, index: group.rules.indexOf(rule), rule })
                          setGroupsValue((current) =>
                            current.map((item) =>
                              item.id === group.id ? { ...item, rules: item.rules.filter((entry) => entry.id !== rule.id) } : item,
                            ),
                          )
                        }}
                      >
                        {msg('移除规则')}
                      </Button>
                    </div>
                  </section>
                ))}
              </div>
              <Button
                type="dashed"
                className="!mt-3 w-full"
                icon={<Plus size={13} />}
                onClick={() =>
                  setGroupsValue((current) =>
                    current.map((item) => (item.id === group.id ? { ...item, rules: [...item.rules, blankRule()] } : item)),
                  )
                }
              >
                {msg('添加规则')}
              </Button>
            </PanelBody>
          </Panel>
        ))}
        <Button
          type="dashed"
          className="!mb-6 w-full"
          icon={<Plus size={13} />}
          onClick={() => setGroupsValue((current) => [...current, blankGroup()])}
        >
          {msg('添加规则组')}
        </Button>
      </div>
    </div>
  )
}
