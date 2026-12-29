import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Modal, Select } from 'antd'
import { useState } from 'react'
import { agentApi } from '@/api/agent'
import { agentSearchWith } from '@/domain/agent-navigation'
import { useMessage } from '@/shell/i18n/messages'
import type { AgentMemberCandidate } from '@/types/agent'
import { agentGroupDetailPath } from '../../agent/paths'
import type { ReleaseLinks, ReleaseScope, TargetBinding } from '../domain/releases'

export const resourceGroups: Record<string, string> = {
  Deployment: 'apps',
  Job: 'batch',
  CronJob: 'batch',
  Ingress: 'networking.k8s.io',
  Service: '',
}
export type Discovery = Pick<
  TargetBinding,
  | 'cluster'
  | 'namespace'
  | 'resource_group_name'
  | 'resource_group_uid'
  | 'registration_uid'
  | 'channel'
  | 'helm_release'
  | 'helm_revision'
  | 'helm_revision_uid'
  | 'resources'
>

function supported(m: AgentMemberCandidate, ns: string) {
  const group = resourceGroups[m.kind]
  return group !== undefined && m.apiVersion === (group ? group + '/v1' : 'v1') && Boolean(m.name) && (!m.namespace || m.namespace === ns)
}

type Props = ReleaseScope & ReleaseLinks & { onSelect: (choice: Discovery) => void; close: () => void }

export function TargetDiscovery({ context, targets, query, navigate, onSelect, close }: Props) {
  const msg = useMessage()
  const { scope, currentUser } = context
  const { cluster, registrationUID } = scope
  const spaces = (scope.namespace && scope.namespace !== '__all__' ? [scope.namespace] : (scope.namespaces ?? [])).filter(
    (n) => n && n !== '__all__',
  )
  const [ns, setNamespace] = useState(spaces.length === 1 ? spaces[0] : undefined)
  const [groupUID, setGroup] = useState<string>()
  const [selection, setSelection] = useState<string[]>([])
  const [helmUID, setHelm] = useState<string>()
  const key = ['agentenv', 'import-target', currentUser, scope.tenant, scope.project, cluster, registrationUID, ns]
  const listing = useQuery({
    queryKey: key,
    queryFn: () => agentApi.listResourceGroups(ns, cluster),
    enabled: Boolean(cluster && ns && spaces.includes(ns)),
    retry: false,
    gcTime: 0,
  })
  const groups = (listing.data?.items ?? []).filter(
    (g) =>
      g.spec.cluster === cluster &&
      g.metadata.uid &&
      !g.metadata.deletionTimestamp &&
      (g.metadata.annotations?.['kubecube.io/agent-member-namespace'] || g.metadata.namespace) === ns,
  )
  const taken = (uid: string) => targets.some((t) => t.resource_group_uid === uid)
  const group = groups.find((g) => g.metadata.uid === groupUID && !taken(groupUID!))
  const name = group?.metadata.name
  const members = useQuery({
    queryKey: [...key, name, groupUID, 'members'],
    queryFn: () => agentApi.listMembers(ns!, name!, cluster),
    enabled: Boolean(ns && name),
    retry: false,
    gcTime: 0,
  })
  const candidates = useQuery({
    queryKey: [...key, name, groupUID, 'candidates'],
    queryFn: () => agentApi.listMemberCandidates(ns!, name!, cluster),
    enabled: false,
    retry: false,
    gcTime: 0,
  })
  const inventory = members.data
  const matched = inventory && inventory.group === name && inventory.namespace === ns && inventory.groupUID === groupUID
  // Candidates have not been declared yet. Only declared objects may be imported.
  const declared = matched && !members.error ? (inventory.declared ?? []).filter((m) => m.class === 'declared' && supported(m, ns!)) : []
  const picked = declared.filter((m) => selection.includes(m.kind + '/' + m.name))
  const other = candidates.data
  const hints =
    other && other.group === name && other.namespace === ns && other.cluster === cluster && other.groupUID === groupUID
      ? (other.candidates ?? []).filter((m) => supported(m, ns!)).map((m) => m.kind + '/' + m.name)
      : undefined
  const releases = (group?.spec.helmBindings ?? []).filter(
    (h) => h.cluster === cluster && h.namespace === ns && h.name && h.uid && (h.revision ?? 0) > 0,
  )
  const helm = releases.find((h) => h.uid === helmUID)
  const ready =
    !listing.error && !listing.isFetching && Boolean(helm || (picked.length && picked.length === selection.length && !members.isFetching))
  function choose() {
    if (!ready || !groupUID || !name || !ns) return
    const identity = {
      cluster,
      namespace: ns,
      registration_uid: registrationUID || '',
      resource_group_name: name,
      resource_group_uid: groupUID,
    }
    if (helm) onSelect({ ...identity, channel: 'helm', helm_release: helm.name, helm_revision: helm.revision, helm_revision_uid: helm.uid })
    else
      onSelect({
        ...identity,
        channel: 'native_k8s',
        resources: picked.map((m) => ({
          kind: m.kind,
          version: 'v1',
          group: resourceGroups[m.kind],
          name: m.name,
          uid: m.uid,
          component_name: '',
        })),
      })
  }
  function resetSelection() {
    setSelection([])
    setHelm(undefined)
  }
  return (
    <Modal
      open
      title={msg('从资源组导入')}
      okText={msg('填写绑定信息')}
      onOk={choose}
      onCancel={close}
      okButtonProps={{ disabled: !ready }}
    >
      <div className="grid gap-3">
        <span>{msg('当前集群 {{0}} · 仅查询所选空间，不会修改成员或升级 Helm。', cluster)}</span>
        <Select
          aria-label={msg('导入空间')}
          placeholder={msg('选择空间')}
          value={ns}
          options={spaces.map((value) => ({ value }))}
          onChange={(value) => {
            setNamespace(value)
            setGroup(undefined)
            resetSelection()
          }}
        />
        {!spaces.length ? <Alert type="warning" showIcon title={msg('当前工作空间没有可选空间，请检查项目和集群。')} /> : null}
        <Select
          aria-label={msg('导入资源组')}
          placeholder={msg('选择资源组')}
          disabled={!ns}
          value={groupUID}
          loading={listing.isFetching}
          options={groups.map((g) => ({
            value: g.metadata.uid!,
            disabled: taken(g.metadata.uid!),
            label: taken(g.metadata.uid!) ? msg('{{0}} · 已绑定', g.metadata.name) : g.metadata.name,
          }))}
          onChange={(value) => {
            setGroup(value)
            resetSelection()
          }}
        />
        {listing.error ? <Alert type="error" title={msg('无法列举资源组，请核对所选空间和查看权限。')} /> : null}
        {group && name && ns ? (
          <>
            <div className="break-all text-xs text-ink-sub">{msg('资源组 UID {{0}}', groupUID)}</div>
            <Select
              aria-label={msg('已声明资源')}
              mode="multiple"
              placeholder={msg('选择已声明资源')}
              value={selection}
              loading={members.isFetching}
              disabled={Boolean(helmUID)}
              onChange={setSelection}
              options={declared.map((m) => ({ value: m.kind + '/' + m.name }))}
            />
            {members.error || (inventory && !matched) ? (
              <Alert type="warning" showIcon title={msg('成员清单不可读或资源组身份已变化，请重新选择。')} />
            ) : null}
            <Select
              aria-label={msg('已绑定 Helm 发布')}
              placeholder={msg('或选择已绑定 Helm 发布')}
              value={helmUID}
              allowClear
              disabled={Boolean(selection.length)}
              onChange={setHelm}
              options={releases.map((h) => ({
                value: h.uid!,
                label: h.name + ' · ' + msg('修订 {{0}}', h.revision),
              }))}
            />
            <div>
              <Button type="link" loading={candidates.isFetching} onClick={() => void candidates.refetch()}>
                {msg('查看组外候选')}
              </Button>
              <Button
                type="link"
                onClick={() => navigate(agentGroupDetailPath(ns, name, agentSearchWith(query, { cluster, namespace: ns })))}
              >
                {msg('前往资源组')}
              </Button>
            </div>
            {candidates.error || (other && !hints) ? (
              <Alert type="warning" title={msg('无法核对组外候选，请检查成员权限与资源组身份。')} />
            ) : hints ? (
              <p className="break-all text-xs text-ink-sub">
                {hints.length ? msg('请在资源组声明成员后重新导入。候选有 {{0}}', hints.join(msg('、'))) : msg('没有可导入的组外候选。')}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
