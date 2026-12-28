import { useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Select, Table, Tag, Typography } from 'antd'
import { Play } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { PERMISSION_OPERATIONS, OPERATION_LABELS } from '@/domain/agent-permission-draft'
import { parseMatchLabels } from '@/domain/agent-session'
import { simulatePermissions, type SimulationResult } from '@/domain/agent-permission-simulate'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { useAgentPermissions } from '../use-permissions'

/**
 * A console-side what-if for one object and one operation. The authoritative
 * decision lives on the platform; this panel makes a wide scope or an
 * overlapping deny visible without creating a sandbox session first.
 */
export function PermissionSimulator({
  api,
  group,
  cluster,
  session,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  session?: AgentSession
}) {
  const msg = useMessage()

  const namespace = group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace)
  const members = useQuery({
    queryKey: ['agent', 'members', cluster, namespace, group.metadata.name],
    queryFn: () => api.listMembers(namespace, group.metadata.name, cluster),
    enabled: Boolean(namespace),
  })
  const [operation, setOperation] = useState('get')
  const [targetNamespace, setTargetNamespace] = useState(namespace)
  const [apiVersion, setApiVersion] = useState('apps/v1')
  const [kind, setKind] = useState('Deployment')
  const [name, setName] = useState('')
  const [uid, setUid] = useState('')
  const [labels, setLabels] = useState('')
  const [annotations, setAnnotations] = useState('')
  const inputKey = JSON.stringify([
    session?.metadata.uid || session?.metadata.name,
    operation,
    targetNamespace,
    apiVersion,
    kind,
    name,
    uid,
    labels,
    annotations,
    permissions.dataUpdatedAt,
    members.dataUpdatedAt,
    group.metadata.uid,
  ])
  const [snapshot, setSnapshot] = useState<{ key: string; outcome: SimulationResult }>()
  const ready = permissions.isSuccess && members.isSuccess && !permissions.isFetching && !members.isFetching
  const result = ready && snapshot?.key === inputKey ? snapshot.outcome : undefined
  const [problem, setProblem] = useState('')

  const run = () => {
    if (!ready) return
    setSnapshot(undefined)
    const labelParse = parseMatchLabels(labels)
    const annotationParse = parseMatchLabels(annotations)
    if (labelParse.problem || annotationParse.problem) {
      setProblem(labelParse.problem || annotationParse.problem || '')
      return
    }
    if (!targetNamespace.trim() || !apiVersion.trim() || !kind.trim() || !name.trim()) {
      setProblem(msg('请填写目标对象的命名空间、apiVersion、kind 和名称'))
      return
    }
    setProblem('')
    setSnapshot({
      key: inputKey,
      outcome: simulatePermissions({
        permissions: permissions.data?.items ?? [],
        group,
        session,
        members: [...(members.data?.declared || []), ...(members.data?.derived || [])],
        operation,
        target: {
          namespace: targetNamespace.trim(),
          apiVersion: apiVersion.trim(),
          kind: kind.trim(),
          name: name.trim(),
          ...(uid.trim() ? { uid: uid.trim() } : {}),
          labels: labelParse.labels,
          annotations: annotationParse.labels,
        },
      }),
    })
  }

  return (
    <Panel className="mb-4" data-test="permission-simulator">
      <PanelBody>
        <Section
          title={msg('权限模拟器')}
          description={
            session
              ? msg(
                  '模拟会话 {{0}} 的操作，合并组默认读取、全组授权和本会话的额外授权。实际执行时还会校验会话工具、实时组成员与成员集群 RBAC。',
                  session.metadata.name,
                )
              : msg('仅模拟组默认读取和全组授权。结果供配置时参考，实际执行时还会校验工具权限、实时组成员与成员集群 RBAC。')
          }
        >
          <Form layout="vertical">
            <div className="grid gap-x-3 md:grid-cols-4">
              <Form.Item label={msg('操作')}>
                <Select
                  value={operation}
                  options={PERMISSION_OPERATIONS.map((entry) => ({ value: entry.value, label: entry.label }))}
                  onChange={setOperation}
                  data-test="simulator-operation"
                />
              </Form.Item>
              <Form.Item label={msg('目标命名空间')} required>
                <Input
                  value={targetNamespace}
                  onChange={(event) => setTargetNamespace(event.target.value)}
                  data-test="simulator-namespace"
                />
              </Form.Item>
              <Form.Item label="apiVersion" required>
                <Input value={apiVersion} onChange={(event) => setApiVersion(event.target.value)} data-test="simulator-apiversion" />
              </Form.Item>
              <Form.Item label="Kind" required>
                <Input value={kind} onChange={(event) => setKind(event.target.value)} data-test="simulator-kind" />
              </Form.Item>
              <Form.Item label={msg('对象名称')} required>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={msg('如 web')}
                  data-test="simulator-name"
                />
              </Form.Item>
              <Form.Item label={msg('对象 UID')} extra={msg('精确对象规则带 UID 时必须匹配。')}>
                <Input value={uid} onChange={(event) => setUid(event.target.value)} data-test="simulator-uid" />
              </Form.Item>
              <Form.Item label={msg('标签')}>
                <Input
                  value={labels}
                  onChange={(event) => setLabels(event.target.value)}
                  placeholder="app=shop"
                  data-test="simulator-labels"
                />
              </Form.Item>
              <Form.Item label={msg('注解')}>
                <Input
                  value={annotations}
                  onChange={(event) => setAnnotations(event.target.value)}
                  placeholder="team=shop"
                  data-test="simulator-annotations"
                />
              </Form.Item>
            </div>
          </Form>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button
              type="primary"
              icon={<Play size={14} />}
              onClick={run}
              loading={permissions.isLoading || members.isLoading}
              disabled={!ready}
              data-test="run-simulator"
            >
              {msg('模拟')}
            </Button>
            {permissions.isError || members.isError ? (
              <Typography.Text type="danger">{userFacingError(permissions.error || members.error)}</Typography.Text>
            ) : null}
          </div>
          {problem ? <Alert className="mb-3" type="warning" showIcon title={msg('请检查输入')} description={problem} /> : null}
          {result ? (
            <div data-test="simulator-result">
              <Alert
                className="mb-3"
                type={result.allowed ? 'success' : 'error'}
                showIcon
                title={`${result.allowed ? msg('允许') : msg('拒绝')}${msg('：')}${OPERATION_LABELS[operation] || operation}`}
                description={result.explanation}
              />
              {result.matches.length ? (
                <Table
                  size="small"
                  pagination={false}
                  rowKey={(entry) => `${entry.name}-${entry.effect}-${entry.reason}`}
                  dataSource={result.matches}
                  columns={[
                    { title: msg('授权'), dataIndex: 'name' },
                    {
                      title: msg('效果'),
                      dataIndex: 'effect',
                      render: (value: string) => (
                        <Tag color={toneTagColor(value === 'Deny' ? 'danger' : 'success')}>
                          {value === 'Deny' ? msg('拒绝') : msg('允许')}
                        </Tag>
                      ),
                    },
                    { title: msg('命中原因'), dataIndex: 'reason' },
                  ]}
                />
              ) : (
                <Typography.Text type="secondary">{msg('没有任何授权规则命中；因此不会允许这次操作。')}</Typography.Text>
              )}
            </div>
          ) : null}
        </Section>
      </PanelBody>
    </Panel>
  )
}
