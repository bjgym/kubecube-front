import { useState, type ReactNode } from 'react'
import { Alert, Button, Checkbox, Input, Popconfirm, Select, Table, Typography } from 'antd'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useMessage } from '@/shell/i18n/messages'
import type { AgentTargetObject } from '@/types/agent'
import type { SessionPermissions } from '@/types/agent-session-unified'

type OperationRow = { group: string; kind: string; operation: string; label: string }
type AdjustmentGroupName = 'additions' | 'restrictions'
type ObjectRule = NonNullable<SessionPermissions['additions']>[number]

interface EditorState {
  owner: AdjustmentGroupName
  index: number | null
  group: string
  target: AgentTargetObject
  operations: string[]
  notice: string
}

interface OperationCandidate {
  operation: string
  label: string
  authorized: boolean
}

/** The API group part of an apiVersion; core resources have an empty group. */
function apiGroup(apiVersion?: string): string {
  const value = (apiVersion || '').trim()
  const slash = value.lastIndexOf('/')
  return slash > 0 ? value.slice(0, slash) : ''
}

function typeKey(group: string, kind: string): string {
  return JSON.stringify([group, kind])
}

function operationKey(group: string, kind: string, operation: string): string {
  return JSON.stringify([group, kind, operation])
}

function inferredGroup(rows: readonly OperationRow[], kind?: string): string {
  const groups = new Set(rows.filter((row) => row.kind === kind).map((row) => row.group))
  return groups.size === 1 ? [...groups][0] : ''
}

function targetType(target: AgentTargetObject, rows: readonly OperationRow[]): { group: string; kind: string } {
  return {
    group: target.apiVersion ? apiGroup(target.apiVersion) : inferredGroup(rows, target.kind),
    kind: target.kind || '',
  }
}

function resourceGroup(resource: AgentTargetObject, rows: readonly OperationRow[]): string {
  return resource.apiVersion ? apiGroup(resource.apiVersion) : inferredGroup(rows, resource.kind)
}

function sameTarget(left: AgentTargetObject, right: AgentTargetObject): boolean {
  if (left.uid && right.uid) return left.uid === right.uid
  return (
    (left.apiVersion || '') === (right.apiVersion || '') &&
    (left.kind || '') === (right.kind || '') &&
    (left.namespace || '') === (right.namespace || '') &&
    (left.name || '') === (right.name || '')
  )
}

function resourceKey(resource: AgentTargetObject): string {
  return JSON.stringify([resource.apiVersion || '', resource.kind || '', resource.namespace || '', resource.name || '', resource.uid || ''])
}

function typeLabel(group: string, kind: string): string {
  return group ? `${kind} · ${group}` : kind
}

function fallbackApiVersion(group: string, kind: string, resources: readonly AgentTargetObject[], rows: readonly OperationRow[]): string {
  const known = resources.find((resource) => resource.kind === kind && resourceGroup(resource, rows) === group && resource.apiVersion)
  return known?.apiVersion || (group ? `${group}/v1` : 'v1')
}

/**
 * The operations the session's type switches currently authorize.
 *
 * An omitted (`undefined`) list carries no authorization information, so it
 * authorizes nothing here. An explicit empty list likewise authorizes nothing.
 */
function allowedOperationKeys(permissions: SessionPermissions): Set<string> {
  const allowed = new Set<string>()
  if (!permissions.operations) return allowed
  for (const rule of permissions.operations) {
    for (const operation of rule.operations || []) {
      allowed.add(operationKey(rule.group || '', rule.kind, operation))
    }
  }
  return allowed
}

function operationLabel(rows: readonly OperationRow[], group: string, kind: string, operation: string): string {
  const exact = rows.find((row) => row.group === group && row.kind === kind && row.operation === operation)
  if (exact) return exact.label || operation
  const fallback = rows.find((row) => row.kind === kind && row.operation === operation)
  return fallback?.label || operation
}

/** One row per operation; existing selected operations stay visible even when the caller no longer lists them. */
function operationCandidates(
  rows: readonly OperationRow[],
  group: string,
  kind: string,
  selected: readonly string[],
  allowed: Set<string>,
): OperationCandidate[] {
  const seen = new Set<string>()
  const candidates: OperationCandidate[] = []
  for (const row of rows) {
    if (row.group !== group || row.kind !== kind || seen.has(row.operation)) continue
    seen.add(row.operation)
    candidates.push({
      operation: row.operation,
      label: row.label || row.operation,
      authorized: allowed.has(operationKey(group, kind, row.operation)),
    })
  }
  for (const operation of selected) {
    if (seen.has(operation)) continue
    seen.add(operation)
    candidates.push({
      operation,
      label: operation,
      authorized: allowed.has(operationKey(group, kind, operation)),
    })
  }
  return candidates
}

export interface SessionResourceAdjustmentsProps {
  permissions: SessionPermissions
  onChange: (value: SessionPermissions) => void
  cluster: string
  resources: AgentTargetObject[]
  rows: OperationRow[]
  renderSessionApproval?: (row: OperationRow) => ReactNode
}

/**
 * The session's per-object additions and restrictions.
 *
 * Additions grant an operation on an object outside the original resource
 * selection; restrictions take one away from an object inside it. Both lists
 * can be configured together and are submitted beside the per-kind switches,
 * which this component never rewrites. A target is bound by UID; typing a name
 * resolves the UID from the supplied resource list, and a manual UID remains the
 * fallback when no matching object is available. Only operations authorized by
 * the per-kind switches are selectable.
 */
export function SessionResourceAdjustments({
  permissions,
  onChange,
  cluster,
  resources,
  rows,
  renderSessionApproval,
}: SessionResourceAdjustmentsProps) {
  const msg = useMessage()
  const [editor, setEditor] = useState<EditorState | null>(null)

  const additions = permissions.additions ?? []
  const restrictions = permissions.restrictions ?? []
  const allowed =
    permissions.operations === undefined
      ? new Set(rows.map((row) => operationKey(row.group, row.kind, row.operation)))
      : allowedOperationKeys(permissions)

  const typeChoices: Array<{ group: string; kind: string }> = []
  const seenTypes = new Set<string>()
  for (const row of rows) {
    const key = typeKey(row.group, row.kind)
    if (seenTypes.has(key)) continue
    seenTypes.add(key)
    typeChoices.push({ group: row.group, kind: row.kind })
  }
  if (editor && editor.target.kind) {
    const key = typeKey(editor.group, editor.target.kind)
    if (!seenTypes.has(key)) typeChoices.unshift({ group: editor.group, kind: editor.target.kind })
  }

  const editorGroup = editor?.group || ''
  const editorKind = editor?.target.kind || ''
  const approvalFor = ({ operation, label }: OperationCandidate) =>
    renderSessionApproval?.({ group: editorGroup, kind: editorKind, operation, label })
  const candidates = editor ? operationCandidates(rows, editorGroup, editorKind, editor.operations, allowed) : []
  const unauthorizedSelection = candidates.some((candidate) => !candidate.authorized && editor?.operations.includes(candidate.operation))
  const resourcesOfType = editor
    ? resources.filter(
        (resource) => editor.index === null && resource.kind === editor.target.kind && resourceGroup(resource, rows) === editor.group,
      )
    : []
  const resourceOptions = resourcesOfType.map((resource) => ({
    value: resourceKey(resource),
    label: `${cluster} / ${resource.namespace || '-'} / ${resource.kind || '-'} / ${resource.name || '-'}${
      resource.uid ? ` · UID ${resource.uid}` : ''
    }`,
  }))
  const selectedResource =
    editor && editor.index === null && editor.target.kind
      ? resourcesOfType.find((resource) => sameTarget(resource, editor.target))
      : undefined

  const enteredName = editor && editor.index === null ? (editor.target.name || '').trim() : ''
  const enteredNamespace = editor && editor.index === null ? (editor.target.namespace || '').trim() : ''
  const nameMatches =
    editor && editor.index === null && editor.target.kind && enteredName
      ? resources.filter(
          (resource) =>
            resource.kind === editor.target.kind &&
            resourceGroup(resource, rows) === editor.group &&
            (resource.name || '').trim() === enteredName &&
            (!enteredNamespace || (resource.namespace || '') === enteredNamespace),
        )
      : []
  const knownUID = nameMatches.length === 1 ? nameMatches[0].uid || '' : ''
  const uidMismatch = Boolean(knownUID && (editor?.target.uid || '').trim() && (editor?.target.uid || '').trim() !== knownUID)

  let problem = ''
  if (editor) {
    if (!editor.target.kind) problem = msg('请选择资源类型')
    else if (!(editor.target.name || '').trim()) problem = msg('请填写资源名称')
    else if (!(editor.target.uid || '').trim()) problem = msg('请填写对象 UID')
    else if (!editor.operations.length) problem = msg('请至少选择一个操作')
    else if (unauthorizedSelection) problem = msg('已选操作包含未授权操作，请取消勾选后再保存')
    else if (editor.index === null && (permissions[editor.owner] ?? []).some((rule) => sameTarget(rule.target, editor.target)))
      problem = msg('该资源已在列表中，请编辑现有项')
    else if (uidMismatch) problem = msg('填写的 UID 与资源列表中的对象不一致，请核对后再保存')
  }

  function startAdd(owner: AdjustmentGroupName) {
    setEditor({ owner, index: null, group: '', target: {}, operations: [], notice: '' })
  }

  function startEdit(owner: AdjustmentGroupName, index: number) {
    const rule = (permissions[owner] ?? [])[index]
    if (!rule) return
    const type = targetType(rule.target, rows)
    setEditor({
      owner,
      index,
      group: type.group,
      target: { ...rule.target },
      operations: [...(rule.operations || [])],
      notice: '',
    })
  }

  function removeRule(owner: AdjustmentGroupName, index: number) {
    const list = [...(permissions[owner] ?? [])].filter((_, at) => at !== index)
    if (owner === 'additions') onChange({ ...permissions, additions: list })
    else onChange({ ...permissions, restrictions: list })
    if (editor?.owner === owner && editor.index === index) setEditor(null)
  }

  function chooseType(value: string) {
    const choice = typeChoices.find((entry) => typeKey(entry.group, entry.kind) === value)
    if (!choice || !editor) return
    setEditor({
      ...editor,
      group: choice.group,
      target: { kind: choice.kind },
      operations: [],
      notice: '',
    })
  }

  function chooseResource(value: string) {
    const resource = resourcesOfType.find((entry) => resourceKey(entry) === value)
    if (!resource || !editor) return
    setEditor({ ...editor, target: { ...resource }, notice: '' })
  }

  function updateTarget(patch: Partial<AgentTargetObject>, clearUID = false) {
    if (!editor) return
    setEditor({
      ...editor,
      target: { ...editor.target, ...patch, ...(clearUID ? { uid: '' } : {}) },
      notice: '',
    })
  }

  function resolveUID() {
    if (!editor) return
    const name = (editor.target.name || '').trim()
    const namespace = (editor.target.namespace || '').trim()
    if (!name) {
      setEditor({ ...editor, notice: msg('请填写资源名称后再解析 UID') })
      return
    }
    const matches = resources.filter(
      (resource) =>
        resource.kind === editor.target.kind &&
        resourceGroup(resource, rows) === editor.group &&
        (resource.name || '').trim() === name &&
        (!namespace || (resource.namespace || '') === namespace),
    )
    if (!matches.length) {
      setEditor({ ...editor, notice: msg('未在资源列表中找到同名对象，请手工填写对象 UID') })
      return
    }
    if (matches.length > 1) {
      setEditor({ ...editor, notice: msg('找到多个同名对象，请填写空间后重试，或手工填写对象 UID') })
      return
    }
    const match = matches[0]
    if (!match.uid) {
      setEditor({ ...editor, notice: msg('该对象没有可用 UID，请手工填写对象 UID') })
      return
    }
    setEditor({
      ...editor,
      target: {
        ...editor.target,
        ...(match.apiVersion ? { apiVersion: match.apiVersion } : {}),
        ...(match.namespace ? { namespace: match.namespace } : {}),
        name: match.name || name,
        uid: match.uid,
      },
      notice: '',
    })
  }

  function saveEditor() {
    if (!editor || problem) return
    const target: AgentTargetObject = {
      apiVersion: (editor.target.apiVersion || fallbackApiVersion(editor.group, editor.target.kind || '', resources, rows)).trim(),
      kind: editor.target.kind || '',
      name: (editor.target.name || '').trim(),
      uid: (editor.target.uid || '').trim(),
      ...((editor.target.namespace || '').trim() ? { namespace: (editor.target.namespace || '').trim() } : {}),
    }
    const operations = candidates
      .filter((candidate) => editor.operations.includes(candidate.operation))
      .map((candidate) => candidate.operation)
    const list = [...(permissions[editor.owner] ?? [])]
    const original = editor.index === null ? undefined : list[editor.index]
    const rule: ObjectRule = {
      cluster: original?.cluster ?? cluster,
      target,
      operations,
    }
    if (editor.index === null) list.push(rule)
    else list[editor.index] = rule
    if (editor.owner === 'additions') onChange({ ...permissions, additions: list })
    else onChange({ ...permissions, restrictions: list })
    setEditor(null)
  }

  return (
    <section className="rounded-md border border-line-soft" data-test="session-resource-adjustments">
      <div className="grid gap-3 border-t border-line-soft p-3" data-test="session-resource-adjustments-body">
        {(
          [
            {
              owner: 'additions' as const,
              title: msg('额外添加资源'),
              description: msg('从你有权委派的资源中，补充会话范围外的资源和操作。'),
              empty: msg('未添加额外资源，沿用会话原有范围。'),
              addLabel: msg('添加资源'),
              operationsTitle: msg('允许的操作'),
            },
            {
              owner: 'restrictions' as const,
              title: msg('额外限制资源'),
              description: msg('禁止会话对指定资源执行选定操作，与额外添加同时命中时以限制为准。'),
              empty: msg('未设置额外限制，沿用会话操作权限。'),
              addLabel: msg('添加限制'),
              operationsTitle: msg('禁止的操作'),
            },
          ] as const
        ).map((group) => {
          const list = group.owner === 'additions' ? additions : restrictions
          const editing = editor?.owner === group.owner
          return (
            <section key={group.owner} className="grid gap-2" data-test={`session-resource-${group.owner}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Typography.Text strong>{group.title}</Typography.Text>
                <Typography.Text type="secondary" className="text-xs">
                  {list.length} {msg('项')}
                </Typography.Text>
                <Typography.Text type="secondary" className="text-xs">
                  {group.description}
                </Typography.Text>
                <Button
                  size="small"
                  className="ml-auto"
                  icon={<Plus size={14} />}
                  disabled={Boolean(editor)}
                  onClick={() => startAdd(group.owner)}
                  data-test={`session-resource-${group.owner}-add`}
                >
                  {group.addLabel}
                </Button>
              </div>
              {editing && editor ? (
                <div className="grid gap-2 rounded-md border border-line-soft p-2" data-test={`session-resource-${group.owner}-editor`}>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Typography.Text strong>{editor.index === null ? group.addLabel : msg('编辑资源')}</Typography.Text>
                    <Typography.Text type="secondary">
                      {msg('集群')}{' '}
                      {editor.index === null ? cluster || '-' : (permissions[editor.owner]?.[editor.index]?.cluster ?? cluster) || '-'}
                    </Typography.Text>
                  </div>
                  {editor.index === null ? (
                    <div className="grid gap-2">
                      <label className="grid gap-1 text-xs">
                        <span>{msg('资源类型')}</span>
                        <Select
                          aria-label={msg('资源类型')}
                          placeholder={msg('选择资源类型')}
                          value={editor.target.kind ? typeKey(editor.group, editor.target.kind) : undefined}
                          options={typeChoices.map((choice) => ({
                            value: typeKey(choice.group, choice.kind),
                            label: typeLabel(choice.group, choice.kind),
                          }))}
                          onChange={(value) => {
                            if (value) chooseType(value)
                          }}
                          data-test={`session-resource-${group.owner}-type`}
                        />
                      </label>
                      <label className="grid gap-1 text-xs">
                        <span>{msg('选择已有资源')}</span>
                        <Select
                          allowClear
                          showSearch={{ optionFilterProp: 'label' }}
                          aria-label={msg('选择已有资源')}
                          placeholder={msg('从已有资源中选择，显示空间、类型、名称与 UID')}
                          value={selectedResource ? resourceKey(selectedResource) : undefined}
                          options={resourceOptions}
                          disabled={!editor.target.kind}
                          onChange={(value) => {
                            if (value) chooseResource(value)
                          }}
                          data-test={`session-resource-${group.owner}-resource`}
                        />
                      </label>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1 text-xs">
                          <span>{msg('空间')}</span>
                          <Input
                            className="!w-36"
                            aria-label={msg('空间')}
                            value={editor.target.namespace || ''}
                            onChange={(event) => updateTarget({ namespace: event.target.value }, true)}
                          />
                        </label>
                        <label className="grid gap-1 text-xs">
                          <span>{msg('资源名称')}</span>
                          <Input
                            className="!w-44"
                            aria-label={msg('资源名称')}
                            value={editor.target.name || ''}
                            onChange={(event) => updateTarget({ name: event.target.value }, true)}
                          />
                        </label>
                        <label className="grid gap-1 text-xs">
                          <span>{msg('对象 UID')}</span>
                          <Input
                            className="!w-64"
                            aria-label={msg('对象 UID')}
                            placeholder={msg('解析不到时手工填写')}
                            value={editor.target.uid || ''}
                            onChange={(event) => updateTarget({ uid: event.target.value })}
                          />
                        </label>
                        <Button size="small" onClick={resolveUID} disabled={!editor.target.kind || !(editor.target.name || '').trim()}>
                          {msg('按名称解析 UID')}
                        </Button>
                      </div>
                      {editor.notice ? (
                        <Typography.Text type="warning" className="text-xs">
                          {editor.notice}
                        </Typography.Text>
                      ) : null}
                      {uidMismatch ? (
                        <Alert type="warning" showIcon title={msg('填写的 UID 与资源列表中的当前对象不一致，请核对后重新选择或解析。')} />
                      ) : null}
                    </div>
                  ) : (
                    <div className="grid gap-1 rounded-md border border-line-soft px-2 py-1 text-xs">
                      <div className="break-all">
                        <Typography.Text strong>{editor.target.kind || msg('资源')}</Typography.Text>
                        {' / '}
                        <Typography.Text strong>{editor.target.name || editor.target.uid || '-'}</Typography.Text>
                      </div>
                      <div className="text-ink-weak">
                        {msg('集群')} {permissions[editor.owner]?.[editor.index]?.cluster || cluster || '-'} · {msg('空间')}{' '}
                        {editor.target.namespace || '-'} · {msg('类型')} {editor.target.kind || '-'} · UID {editor.target.uid || '-'}
                      </div>
                    </div>
                  )}
                  <div className="grid gap-1">
                    <Typography.Text type="secondary" className="text-xs">
                      {msg('仅可选择资源类型开关已授权的操作；关闭的操作不可添加或限制。')}
                    </Typography.Text>
                    {permissions.operations === undefined ? (
                      <Alert
                        type="info"
                        showIcon
                        title={msg('当前会话未配置资源类型操作开关，未授权的操作不可添加或限制，请先配置资源类型开关。')}
                      />
                    ) : null}
                    <Table<OperationCandidate>
                      size="small"
                      pagination={false}
                      rowKey={(row) => row.operation}
                      dataSource={candidates}
                      scroll={{ y: 240 }}
                      locale={{
                        emptyText: editor.target.kind ? msg('该资源类型没有可选操作') : msg('请先选择资源类型'),
                      }}
                      columns={[
                        {
                          title: group.owner === 'additions' ? msg('允许') : msg('禁止'),
                          key: 'selected',
                          width: 60,
                          render: (_, row) => {
                            const selected = editor.operations.includes(row.operation)
                            return (
                              <Checkbox
                                checked={selected}
                                disabled={!row.authorized && !selected}
                                aria-label={`${msg('选择操作')} ${row.label}`}
                                onChange={(event) => {
                                  setEditor({
                                    ...editor,
                                    operations: event.target.checked
                                      ? [...editor.operations, row.operation]
                                      : editor.operations.filter((operation) => operation !== row.operation),
                                  })
                                }}
                              />
                            )
                          },
                        },
                        {
                          title: msg('操作'),
                          key: 'operation',
                          render: (_, row) => (
                            <span className="text-xs">
                              {row.label}
                              <Typography.Text type="secondary" className="ml-1">
                                {row.operation}
                              </Typography.Text>
                            </span>
                          ),
                        },
                        {
                          title: msg('会话权限'),
                          key: 'authorized',
                          width: 96,
                          render: (_, row) => (
                            <Typography.Text type={row.authorized ? undefined : 'secondary'} className="text-xs">
                              {row.authorized ? msg('已授权') : msg('未授权')}
                            </Typography.Text>
                          ),
                        },
                        {
                          title: msg('会话审批'),
                          key: 'approval',
                          width: 120,
                          render: (_, row) => (row.authorized ? (approvalFor(row) ?? '—') : '—'),
                        },
                        {
                          title: msg('生效结果'),
                          key: 'result',
                          width: 120,
                          render: (_, row) => {
                            if (!row.authorized) return msg('未授权')
                            const selected = editor.operations.includes(row.operation)
                            if (group.owner === 'additions' && !selected) return msg('未添加')
                            if (group.owner === 'restrictions' && selected) return msg('已禁止')
                            return approvalFor(row) ?? (group.owner === 'additions' ? msg('已添加') : msg('沿用会话权限'))
                          },
                        },
                      ]}
                    />
                    <Typography.Text type="secondary" className="text-xs">
                      {msg('审批列仅供参考，最终以确认页的服务端预览为准。')}
                    </Typography.Text>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Typography.Text type="secondary" className="text-xs">
                      {group.owner === 'additions'
                        ? msg('只添加勾选的操作，原有资源范围保持不变。')
                        : msg('只禁止勾选的操作，其他操作沿用会话设置。')}
                    </Typography.Text>
                    <div className="flex items-center gap-2">
                      <Button size="small" onClick={() => setEditor(null)}>
                        {msg('取消')}
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        disabled={Boolean(problem)}
                        onClick={saveEditor}
                        data-test={`session-resource-${group.owner}-save`}
                      >
                        {msg('确定')}
                      </Button>
                    </div>
                  </div>
                  {problem || unauthorizedSelection ? (
                    <Alert type="warning" showIcon title={problem || msg('已选操作包含未授权操作，请取消勾选后再保存')} />
                  ) : null}
                </div>
              ) : list.length ? (
                <div data-test={`session-resource-${group.owner}-list`}>
                  <Table<{ rule: ObjectRule; index: number }>
                    size="small"
                    pagination={false}
                    rowKey={({ rule, index }) => `${resourceKey(rule.target)}-${index}`}
                    dataSource={list.map((rule, index) => ({ rule, index }))}
                    columns={[
                      {
                        title: msg('资源类型'),
                        key: 'kind',
                        render: (_, { rule }) => <Typography.Text strong>{rule.target.kind || msg('资源')}</Typography.Text>,
                      },
                      {
                        title: msg('资源名称'),
                        key: 'name',
                        render: (_, { rule }) => <Typography.Text strong>{rule.target.name || rule.target.uid || '-'}</Typography.Text>,
                      },
                      {
                        title: msg('空间'),
                        key: 'namespace',
                        render: (_, { rule }) => rule.target.namespace || '-',
                      },
                      {
                        title: group.operationsTitle,
                        key: 'operations',
                        render: (_, { rule }) => {
                          const type = targetType(rule.target, rows)
                          const operationText = (rule.operations || [])
                            .map((operation) => operationLabel(rows, type.group, type.kind, operation))
                            .join(msg('、'))
                          return <span className="text-xs">{operationText || '-'}</span>
                        },
                      },
                      {
                        title: msg('操作'),
                        key: 'actions',
                        width: 120,
                        render: (_, { index }) => (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              size="small"
                              type="link"
                              icon={<Pencil size={12} />}
                              disabled={Boolean(editor)}
                              onClick={() => startEdit(group.owner, index)}
                              data-test={`session-resource-${group.owner}-edit-${index}`}
                            >
                              {msg('编辑')}
                            </Button>
                            <Popconfirm
                              title={msg('移除该资源规则？')}
                              description={
                                group.owner === 'additions'
                                  ? msg('移除后，会话不再对该对象额外授予已选操作。')
                                  : msg('移除后，该对象恢复沿用会话的原有操作权限。')
                              }
                              okText={msg('确认移除')}
                              okButtonProps={{ danger: true }}
                              cancelText={msg('取消')}
                              onConfirm={() => removeRule(group.owner, index)}
                            >
                              <Button
                                size="small"
                                type="link"
                                danger
                                icon={<Trash2 size={12} />}
                                data-test={`session-resource-${group.owner}-remove-${index}`}
                              >
                                {msg('移除')}
                              </Button>
                            </Popconfirm>
                          </div>
                        ),
                      },
                    ]}
                  />
                </div>
              ) : (
                <div
                  className="rounded-md border border-line-soft px-2 py-2 text-xs text-ink-weak"
                  data-test={`session-resource-${group.owner}-empty`}
                >
                  {group.empty}
                </div>
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}
