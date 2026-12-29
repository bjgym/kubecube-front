import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Segmented, Select, Tag, Typography } from 'antd'
import { ArrowRight, RotateCcw } from 'lucide-react'
import { helmApi, type Change, type Values } from '@/api/helm'
import { confirmLeave } from '@/shell/confirm'
import { MonacoYamlEditor } from '@/shell/components/MonacoYamlEditor'
import { PageHeader } from '@/shell/components/PageHeader'
import { Panel, PanelBody } from '@/shell/components/primitives'
import { useMessage } from '@/shell/i18n/messages'
import { Back, crumbs, Problem, Progress, SourceSummary, useDirty, type Workspace } from './common'
import { actionLabel, changes, initialValues, parseValues, yaml, type Draft, inProgress, object } from './model'
import { Review } from './Changes'

interface Props {
  workspace: Workspace
  draft: Draft
}
export function Wizard({ workspace: w, draft: d }: Props) {
  const msg = useMessage()
  const { action, release, target } = d
  const install = action === 'install'
  const configured = install || action === 'upgrade' || action === 'update'
  const [step, setStep] = useState(install || action === 'upgrade' ? 0 : configured ? 1 : 2)
  const [name, setName] = useState(d.name)
  const [ns, setNs] = useState(d.scope.namespace)
  const scope = { ...d.scope, namespace: ns }
  const [base] = useState(() => {
    try {
      return initialValues(d)
    } catch {
      return undefined
    }
  })
  const [raw, setRaw] = useState(() => yaml(base))
  const [mode, setMode] = useState('form')
  const [preview, setPreview] = useState<Change>()
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const valid = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) && name.length <= 53
  const records = useQuery({
    queryKey: ['helm', 'changes', scope],
    queryFn: ({ signal }) => helmApi.changes(scope, signal),
    enabled: install,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
  const occupied = install && records.data?.items?.some((x) => x.name === name && inProgress(x))
  const duplicate = install && (occupied || w.releases.some((x) => x.name === name && x.namespace === ns))
  const permitted = w.permissions[ns]?.write && (!configured || w.permissions[ns]?.values)
  const back = async () => {
    if ((raw !== yaml(base) || name !== d.name || ns !== d.scope.namespace) && !(await confirmLeave())) return
    w.navigate(release ? { kind: 'release', release } : undefined)
  }
  useDirty(w.ctx, !sent)
  const run = useMutation({
    mutationFn: async () => {
      const values = configured ? parseValues(raw) : undefined
      if (action === 'update' && values && Object.keys(changes(base || {}, values)).length === 0)
        throw Error(msg('配置没有变化，请修改后重新预览。'))
      return helmApi.preview(scope, {
        name,
        action,
        source: d.source,
        uid: release?.uid,
        revision: release?.revision,
        targetRevision: target?.revision,
        values,
      })
    },
    onSuccess: (change) => {
      setPreview(change)
      setStep(2)
    },
  })
  const submit = () => {
    if (!permitted || duplicate || !valid || run.isPending) return
    setError('')
    if (step === 0) {
      setStep(1)
      return
    }
    run.mutate()
  }
  if (!permitted || !base)
    return (
      <>
        <Back onClick={back} />
        <Alert type="warning" title={base ? msg('没有当前空间的发布权限') : msg('Values 中包含非法键名')} />
      </>
    )
  if (preview)
    return (
      <Review
        item={preview}
        workspace={w}
        onBack={() => {
          setPreview(undefined)
          run.reset()
          setStep(configured ? 1 : 2)
        }}
        onResult={(next) => {
          setSent(true)
          w.navigate({ kind: 'change', namespace: ns, id: next.id })
        }}
      />
    )
  return (
    <>
      <PageHeader
        title={install ? msg('安装 Chart') + ' · ' + d.source?.chart : actionLabel(action) + ' · ' + name}
        breadcrumbs={[...crumbs(), install ? msg('Chart 目录') : msg('发布实例')]}
        description={[scope.cluster, scope.namespace, name].join(' / ')}
        actions={<Back onClick={() => void back()} text={release ? msg('返回实例') : msg('返回目录')} />}
      />
      {configured && <Progress current={step} />}
      <SourceSummary source={d.source || target?.source || release?.source} previous={release?.source} />
      {step === 0 ? (
        <Panel>
          <div className="helm-bar">
            <strong>{install ? msg('安装目标') : msg('升级目标')}</strong>
            <span className="text-ink-weak">
              {scope.project} / {scope.cluster}
            </span>
          </div>
          <PanelBody>
            <Form layout="vertical">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-x-4">
                <Form.Item label={msg('目标空间')} required>
                  <Select
                    id="helm-namespace"
                    aria-label={msg('目标空间')}
                    value={ns}
                    options={w.namespaces.map((value) => ({ value, label: value, disabled: !w.permissions[value]?.write }))}
                    disabled={!install || w.namespaces.length === 1}
                    onChange={setNs}
                  />
                </Form.Item>
                <Form.Item
                  label={msg('发布名称')}
                  required
                  validateStatus={!valid || duplicate ? 'error' : undefined}
                  help={
                    occupied
                      ? msg('该实例存在未完成的变更')
                      : duplicate
                        ? msg('该空间已存在同名实例。')
                        : !valid
                          ? msg('请输入不超过 53 位的小写字母、数字和短横线，首尾不能是短横线。')
                          : undefined
                  }
                >
                  <Input
                    id="helm-name"
                    aria-label={msg('发布名称')}
                    value={name}
                    disabled={!install}
                    maxLength={53}
                    showCount
                    onChange={(e) => setName(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label={msg('Chart 版本')}>
                  <Tag>
                    {d.source?.chart} · {d.source?.version}
                  </Tag>
                </Form.Item>
              </div>
            </Form>
            <div className="helm-row">
              {msg('制品摘要')}
              <Typography.Text className="font-mono text-xs" copyable>
                {d.source?.digest}
              </Typography.Text>
            </div>
          </PanelBody>
        </Panel>
      ) : step === 1 ? (
        <Panel>
          <div className="helm-bar">
            <strong>{msg('配置 Values')}</strong>
            <Segmented
              options={[
                { value: 'form', label: msg('表单') },
                { value: 'yaml', label: 'YAML' },
              ]}
              value={mode}
              onChange={(value) => {
                try {
                  if (value === 'form') parseValues(raw)
                  setMode(value)
                  setError('')
                } catch {
                  setError(msg('请先修正 YAML 格式'))
                }
              }}
            />
            <Button
              size="small"
              type="link"
              icon={<RotateCcw size={13} />}
              onClick={() => {
                setRaw(yaml(base))
                setError('')
                run.reset()
              }}
            >
              {msg('恢复初始配置')}
            </Button>
          </div>
          <PanelBody>
            {mode === 'yaml' ? (
              <MonacoYamlEditor ctx={w.ctx} value={raw} onChange={setRaw} height={320} ariaLabel="values.yaml" />
            ) : (
              <Fields values={parseValues(raw)} onChange={(v) => setRaw(yaml(v))} edit={() => setMode('yaml')} />
            )}
          </PanelBody>
        </Panel>
      ) : (
        <Alert
          type="warning"
          showIcon
          title={
            action === 'rollback'
              ? msg('回滚到修订 {{0}}，不会恢复数据卷及外部数据。', target?.revision)
              : msg('卸载会移除实例及其受管资源，提交前请核对保留项。')
          }
        />
      )}
      {step === 1 && <Alert showIcon type="info" title={msg('敏感字段由服务端保留。可切换至 YAML 编辑嵌套参数，请勿写入真实密钥。')} />}
      {install && <Problem error={records.error} retry={records.refetch} />}
      <Problem error={error || run.error} />
      <div className="flex justify-end gap-2">
        {step === 1 && action !== 'update' && (
          <Button disabled={run.isPending} onClick={() => setStep(0)}>
            {msg('上一步')}
          </Button>
        )}
        <Button
          type="primary"
          data-testid={step === 0 ? 'helm-next' : 'helm-preview'}
          icon={<ArrowRight size={14} />}
          iconPlacement="end"
          loading={run.isPending}
          disabled={!valid || duplicate || !permitted || (install && (records.isPending || !!records.error))}
          onClick={submit}
        >
          {step === 0 ? msg('下一步，配置 Values') : msg('预览变更')}
        </Button>
      </div>
    </>
  )
}

function Fields({ values, onChange, edit }: { values: Values; onChange: (next: Values) => void; edit: () => void }) {
  const msg = useMessage()
  const fields = Object.entries(values).flatMap(([parent, value]) => {
    const entries = object(value)
      ? Object.entries(value).map(([child, leaf]) => ({
          key: parent + '.' + child,
          value: leaf,
          change: (next: unknown) => onChange({ ...values, [parent]: { ...value, [child]: next } }),
        }))
      : [{ key: parent, value, change: (next: unknown) => onChange({ ...values, [parent]: next }) }]
    return entries.filter((x) => ['string', 'number', 'boolean'].includes(typeof x.value))
  })
  return (
    <Form layout="vertical">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-4">
        {fields.map(({ key, value, change }) => {
          return (
            <Form.Item key={key} label={key}>
              {typeof value === 'number' ? (
                <InputNumber
                  aria-label={key}
                  style={{ width: '100%' }}
                  value={value}
                  onChange={(v) => {
                    if (v !== null) change(v)
                  }}
                />
              ) : typeof value === 'boolean' ? (
                <Select
                  aria-label={key}
                  value={String(value)}
                  options={['true', 'false'].map((x) => ({ label: x, value: x }))}
                  onChange={(v) => change(v === 'true')}
                />
              ) : (
                <Input aria-label={key} value={String(value)} onChange={(event) => change(event.target.value)} />
              )}
            </Form.Item>
          )
        })}
      </div>
      <Button type="link" onClick={edit}>
        {msg('编辑完整 YAML')}
      </Button>
    </Form>
  )
}
