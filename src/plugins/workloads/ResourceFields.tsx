import { AutoComplete, Button, Input, Select, Typography } from 'antd'
import { useState } from 'react'
import { Field, RowGrid, KeyValueEditor } from '@/shell/components/primitives'
import { rowProblem, type GuideState } from '@/domain/guided-editor'
import { namedOrNumericPort, serviceSelectorFromWorkload } from '@/domain/service'
import { decodeBase64, type SecretForm } from '@/domain/resource-editor/adapters/secret'
import type { ServiceForm } from '@/domain/resource-editor/adapters/service'
import type { IngressPathForm } from '@/domain/ingress'
import type { KubeResource } from '@/types/api'
import { useResourceOptions } from './useResourceOptions'

export function ServiceSelection({ service, onChange }: { service: ServiceForm; onChange: (next: ServiceForm) => void }) {
  const context = [useResourceOptions('deployments'), useResourceOptions('statefulsets'), useResourceOptions('daemonsets')]
  const pods = useResourceOptions('pods')
  const sources = context
    .flatMap((query) => query.data || [])
    .map((item) => ({
      value: (item.kind || '工作负载') + '/' + item.metadata.name,
      selector: serviceSelectorFromWorkload(item.spec || {}),
    }))
  const keys = service.serviceSelector.filter((row) => row.key)
  const count = pods.data?.filter((item) => keys.every((row) => item.metadata.labels?.[row.key] === row.value)).length
  return (
    <Field label="Pod 选择器" full>
      <Select
        className="w-full mb-2"
        showSearch
        placeholder="选择工作负载，导入其选择器"
        options={sources.map(({ value }) => ({ value }))}
        value={service.serviceTarget || undefined}
        onChange={(value) => {
          const selector = sources.find((v) => v.value === value)?.selector || {}
          onChange({ ...service, serviceTarget: value, serviceSelector: Object.entries(selector).map(([key, value]) => ({ key, value })) })
        }}
      />
      {context.some((q) => q.isError) && <p>部分工作负载无法读取，可手工填写标签。</p>}
      <KeyValueEditor
        entries={service.serviceSelector}
        onChange={(serviceSelector) => onChange({ ...service, serviceSelector, serviceTarget: '' })}
        keyPlaceholder="标签键"
        valuePlaceholder="标签值"
      />
      <p>
        {!keys.length
          ? '无选择器，不自动关联 Pod'
          : pods.isError
            ? '无法获取匹配数量，请检查权限'
            : pods.isLoading
              ? '正在检查匹配范围…'
              : '匹配当前空间的 ' + count + ' 个 Pod'}
      </p>
    </Field>
  )
}
export function IngressBackend({ value, onChange, id }: { value: IngressPathForm; onChange: (next: IngressPathForm) => void; id: string }) {
  const services = useResourceOptions('services')
  const selected = services.data?.find((item) => item.metadata.name === value.serviceName)
  const ports = (selected?.spec?.ports ?? []) as Array<{ name?: string; port: number }>
  return (
    <>
      <AutoComplete
        id={id}
        placeholder="Service"
        value={value.serviceName}
        onChange={(serviceName) => onChange({ ...value, serviceName })}
        options={services.data?.map((item) => ({ value: item.metadata.name }))}
      />
      <AutoComplete
        aria-label="服务端口或端口名"
        placeholder="服务端口或端口名"
        options={ports.flatMap((p) => [String(p.port), ...(p.name ? [p.name] : [])]).map((value) => ({ value }))}
        value={String(value.servicePort)}
        onChange={(v) => onChange({ ...value, servicePort: namedOrNumericPort(v) })}
      />
      {services.isError && <span>无法列举 Service，可手工输入名称和端口。</span>}
    </>
  )
}
type DataRow = SecretForm['data'][number]
export function DataFields({
  rows,
  source,
  secret = false,
  onChange,
}: {
  rows: DataRow[]
  source?: KubeResource
  secret?: boolean
  onChange: (rows: DataRow[]) => void
}) {
  const [shown, setShown] = useState<string>()
  return (
    <>
      {rows.map((row, i) => {
        const error = rowProblem(rows, i)
        const change = (next: Partial<DataRow>) => onChange(rows.map((item, j) => (i === j ? { ...item, ...next } : item)))
        const text = source?.stringData as Record<string, string> | undefined
        const stored = secret && !row.fresh && (Object.hasOwn(source?.data ?? {}, row.key) || Object.hasOwn(text ?? {}, row.key))
        const intent = stored ? (row.intent ?? 'keep') : 'replace'
        return (
          <div className="mb-3" key={i}>
            <RowGrid>
              <Input
                id={'data-' + i}
                placeholder="键 / 文件名"
                value={row.key}
                status={error ? 'error' : undefined}
                disabled={stored}
                onChange={(e) => change({ key: e.target.value })}
              />
              {stored && (
                <Select
                  aria-label={row.key + ' 的处理方式'}
                  value={intent}
                  options={[
                    { label: '保留', value: 'keep' },
                    { label: '替换', value: 'replace' },
                    { label: '置空', value: 'empty' },
                    { label: '删除', value: 'delete' },
                  ]}
                  onChange={(intent) => {
                    setShown(undefined)
                    change({ intent, value: intent === 'keep' ? text?.[row.key] || '' : '' })
                  }}
                />
              )}
              {stored && intent === 'keep' && (
                <Button onClick={() => setShown(shown === row.key ? undefined : row.key)}>
                  {shown === row.key ? '隐藏' : '显示已配置值'}
                </Button>
              )}
              {!stored && (
                <Button danger onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                  移除此行
                </Button>
              )}
            </RowGrid>
            {error && <Typography.Text type="danger">{error}</Typography.Text>}
            {stored && intent === 'keep' && shown === row.key && <pre>{text?.[row.key] ?? decodeBase64(source?.data?.[row.key])}</pre>}
            {intent === 'replace' &&
              (secret ? (
                <Input.Password
                  id={'replacement-' + i}
                  autoComplete="new-password"
                  value={row.value}
                  placeholder="输入新的值"
                  onChange={(e) => change({ value: e.target.value })}
                />
              ) : (
                <Input.TextArea
                  autoSize={{ minRows: 3, maxRows: 16 }}
                  value={row.value}
                  placeholder="值或多行文件内容"
                  onChange={(e) => change({ value: e.target.value })}
                />
              ))}
            {intent === 'delete' && <Typography.Text type="danger">提交后删除该键和值</Typography.Text>}
            {intent === 'empty' && <p>保留键名并写入空字符串</p>}
          </div>
        )
      })}
      <Button onClick={() => onChange([...rows, { key: '', value: '', fresh: true }])}>添加数据</Button>
    </>
  )
}
export function TlsFields({
  form,
  existing,
  onChange,
}: {
  form: SecretForm
  existing?: KubeResource
  onChange: (next: SecretForm) => void
}) {
  const mode = existing ? form.tlsMode || 'keep' : 'replace'
  const original = (key: string) =>
    (existing?.stringData as Record<string, string> | undefined)?.[key] ?? decodeBase64(existing?.data?.[key])
  return (
    <>
      {existing && (
        <Field label="已配置证书和私钥" full>
          <Select
            value={mode}
            options={[
              { label: '保留，不展示内容', value: 'keep' },
              { label: '查看当前值', value: 'view' },
              { label: '替换证书和私钥', value: 'replace' },
            ]}
            onChange={(tlsMode) =>
              onChange({
                ...form,
                tlsMode,
                tlsCrt: tlsMode === 'replace' ? '' : original('tls.crt'),
                tlsKey: tlsMode === 'replace' ? '' : original('tls.key'),
              })
            }
          />
        </Field>
      )}
      {mode !== 'keep' && (
        <>
          <Field label="证书 tls.crt" full>
            <Input.TextArea
              id="tls-crt"
              rows={4}
              readOnly={mode === 'view'}
              value={form.tlsCrt}
              onChange={(e) => onChange({ ...form, tlsCrt: e.target.value })}
            />
          </Field>
          <Field label="私钥 tls.key" full>
            <Input.TextArea
              rows={4}
              readOnly={mode === 'view'}
              value={form.tlsKey}
              onChange={(e) => onChange({ ...form, tlsKey: e.target.value })}
            />
          </Field>
        </>
      )}
    </>
  )
}
export function ClaimFields({
  value,
  source,
  editing,
  onChange,
}: {
  value: GuideState['pvc']
  source?: KubeResource
  editing: boolean
  onChange: (next: GuideState['pvc']) => void
}) {
  const classes = useResourceOptions('storageclasses', true, {
    kind: 'StorageClass',
    plural: 'storageclasses',
    version: 'v1',
    group: 'storage.k8s.io',
    namespaced: false,
  })
  const current = classes.data?.find((c) => c.metadata.name === value.storageClass)
  const bound = editing && source?.status?.phase === 'Bound'
  const expand = current ? current.allowVolumeExpansion === true : undefined
  return (
    <>
      <Field label="申请容量">
        <Input
          id="pvc-storage"
          disabled={bound && expand === false}
          value={value.storage}
          onChange={(e) => onChange({ ...value, storage: e.target.value })}
        />
        <p>
          1Gi = 1024Mi。{bound ? '已绑定的卷不能缩容。' : ''}
          {expand === true ? '存储类别允许扩容。' : expand === false ? '存储类别未开启扩容。' : '扩容能力未知，请核实存储类别。'}
        </p>
      </Field>
      <Field label="存储类别">
        <AutoComplete
          value={value.storageClass}
          disabled={editing}
          options={classes.data?.map((item) => ({ value: item.metadata.name }))}
          placeholder="留空使用默认类别"
          onChange={(storageClass) => onChange({ ...value, storageClass })}
        />
        {classes.isError && <p>无法列举类别，请核对名称后手工输入。</p>}
      </Field>
      <Field label="访问模式">
        {editing ? (
          <p>{((source?.spec?.accessModes as string[]) || []).join('、')} · 已有卷的类别和访问模式不可更改</p>
        ) : (
          <Select
            value={value.accessMode}
            options={['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany', 'ReadWriteOncePod'].map((value) => ({ value }))}
            onChange={(accessMode) => onChange({ ...value, accessMode })}
          />
        )}
      </Field>
    </>
  )
}
