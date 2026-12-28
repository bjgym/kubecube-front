import { useMessage } from '@/shell/i18n/messages'
import { useState, useEffect } from 'react'
import { Button, Collapse, Input, InputNumber, Select, Switch, Typography } from 'antd'
import { Minus, Plus } from 'lucide-react'
import { Field, FieldGrid, GroupTitle, RowGrid } from '@/shell/components/primitives.tsx'
import { logConfigSpec, logConfigProblem, type LogConfigForm } from '@/domain/logconfig-form'

/**
 * Creating a LogConfig was bare YAML with `spec: {}`, which the service accepts
 * as "collect stdout with the defaults": the operator receives a configuration
 * they did not describe and cannot see. The wizard asks the seven groups the
 * Vue one asked, and answers with a spec the serializer already understands.
 */
export function LogConfigGuide({
  state,
  onChange,
  expand,
}: {
  state: LogConfigForm
  onChange: (next: LogConfigForm) => void
  expand?: boolean
}) {
  const msg = useMessage()

  const [sample, setSample] = useState('{"level":"info","message":"started"}')
  const [preview, setPreview] = useState('')
  const [run, setRun] = useState(false)
  useEffect(() => {
    if (!run) return
    const worker = new Worker(new URL('./log-sample.worker.ts', import.meta.url), { type: 'module' })
    const finish = (text: string) => {
      setPreview(text)
      setRun(false)
    }
    worker.onmessage = ({ data }) => finish(data === null ? msg('样例解析失败，请检查多行规则。') : JSON.stringify(data, null, 2))
    worker.onerror = () => finish(msg('解析失败，请检查样例与规则'))
    const timer = window.setTimeout(() => finish(msg('解析超时，请简化规则或缩短样例')), 2000)
    worker.postMessage({ state, sample, unmatched: msg('未匹配') })
    return () => {
      window.clearTimeout(timer)
      worker.terminate()
    }
  }, [run, state, sample, msg])
  const patch = (next: Partial<LogConfigForm>) => onChange({ ...state, ...next })
  const problem = logConfigProblem(state)
  return (
    <>
      <p className="mb-2">{msg('表单编辑第一项输入。其他路径、输入及字段会保留，如需修改可切换至 YAML。')}</p>
      <details>
        <summary>
          {msg('查看全部采集路径、容器和匹配规则（')}
          {1 + (state.extraInputs?.length || 0)} {msg('项输入）')}
        </summary>
        <pre className="max-h-64 overflow-auto">{JSON.stringify(logConfigSpec(state), null, 2)}</pre>
      </details>
      <FieldGrid>
        <Field label={msg('采集类型')}>
          <Select
            value={state.type}
            options={[
              { label: msg('容器标准输出（stdout）'), value: 'dockerStdout' },
              { label: msg('容器内日志文件'), value: 'k8sLogfile' },
            ]}
            onChange={(type) => patch({ type })}
          />
        </Field>
        {state.type === 'k8sLogfile' ? (
          <>
            <Field label={msg('文件路径')}>
              <Input
                id="log-file"
                value={state.path}
                placeholder="/var/log/app.log"
                onChange={(event) => patch({ path: event.target.value })}
              />
            </Field>
            <Field label={msg('容器名（可选）')}>
              <Input
                value={state.containerName}
                placeholder={msg('留空表示匹配全部容器')}
                onChange={(event) => patch({ containerName: event.target.value })}
              />
            </Field>
          </>
        ) : null}
      </FieldGrid>

      <GroupTitle>{msg('对象选择器（labelSelector）')}</GroupTitle>
      {state.labelSelector.map((row, index) => (
        <RowGrid className="mb-2" key={`sel-${index}`}>
          <Input
            value={row.key}
            placeholder={msg('标签键')}
            onChange={(event) =>
              patch({ labelSelector: state.labelSelector.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
            }
          />
          <Input
            value={row.value}
            placeholder={msg('标签值，多个用逗号分隔')}
            onChange={(event) =>
              patch({ labelSelector: state.labelSelector.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
            }
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label={msg('删除选择器')}
            onClick={() => patch({ labelSelector: state.labelSelector.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button icon={<Plus size={14} />} onClick={() => patch({ labelSelector: [...state.labelSelector, { key: 'app', value: '' }] })}>
        {msg('添加选择器')}
      </Button>

      <Collapse
        defaultActiveKey={expand ? ['advanced'] : []}
        size="small"
        className="mt-3"
        items={[
          {
            key: 'advanced',
            label: msg('解析、过滤与保留（可选）'),
            children: (
              <>
                <GroupTitle>{msg('匹配字段（matchFields）')}</GroupTitle>
                {state.matchFields.map((row, index) => (
                  <RowGrid className="mb-2" key={`match-${index}`}>
                    <Input
                      id={index === 0 ? 'log-fields' : undefined}
                      value={row.key}
                      placeholder={msg('匹配字段名，例如 app')}
                      onChange={(event) =>
                        patch({
                          matchFields: state.matchFields.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)),
                        })
                      }
                    />
                    <Input
                      value={row.value}
                      placeholder={msg('匹配值，多个值用逗号分隔')}
                      onChange={(event) =>
                        patch({
                          matchFields: state.matchFields.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)),
                        })
                      }
                    />
                    <Button
                      type="text"
                      danger
                      icon={<Minus size={14} />}
                      aria-label={msg('删除匹配字段')}
                      onClick={() => patch({ matchFields: state.matchFields.filter((_item, i) => i !== index) })}
                    />
                  </RowGrid>
                ))}
                <Button icon={<Plus size={14} />} onClick={() => patch({ matchFields: [...state.matchFields, { key: 'app', value: '' }] })}>
                  {msg('添加匹配字段')}
                </Button>

                <GroupTitle>{msg('解析字段（fields）')}</GroupTitle>
                {state.fields.map((row, index) => (
                  <RowGrid className="mb-2" key={`field-${index}`}>
                    <Input
                      value={row.key}
                      placeholder={msg('字段名，例如 level')}
                      onChange={(event) =>
                        patch({ fields: state.fields.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
                      }
                    />
                    <Input
                      value={row.value}
                      placeholder={msg('取值表达式，例如 json.level')}
                      onChange={(event) =>
                        patch({ fields: state.fields.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
                      }
                    />
                    <Button
                      type="text"
                      danger
                      icon={<Minus size={14} />}
                      aria-label={msg('删除解析字段')}
                      onClick={() => patch({ fields: state.fields.filter((_item, i) => i !== index) })}
                    />
                  </RowGrid>
                ))}
                <Button icon={<Plus size={14} />} onClick={() => patch({ fields: [...state.fields, { key: 'level', value: '' }] })}>
                  {msg('添加解析字段')}
                </Button>

                <GroupTitle>{msg('多行合并与忽略规则')}</GroupTitle>
                <FieldGrid>
                  <Field label={msg('开启多行合并')}>
                    <Switch checked={state.multilineActive} onChange={(multilineActive) => patch({ multilineActive })} />
                  </Field>
                  {state.multilineActive ? (
                    <Field label={msg('起始行正则')}>
                      <Input
                        id="log-pattern"
                        value={state.multilinePattern}
                        placeholder={'^\\d{4}-\\d{2}-\\d{2}'}
                        onChange={(event) => patch({ multilinePattern: event.target.value })}
                      />
                    </Field>
                  ) : null}
                  <Field label={msg('忽略早于（ignoreOlder）')}>
                    <Input
                      id="log-duration"
                      value={state.ignoreOlder}
                      placeholder="6h"
                      onChange={(event) => patch({ ignoreOlder: event.target.value })}
                    />
                  </Field>
                  <Field label={msg('排除文件')} full>
                    <Select
                      mode="tags"
                      value={state.excludeFiles}
                      placeholder={msg('输入文件名后回车，例如 /var/log/app.log.1')}
                      onChange={(excludeFiles) => patch({ excludeFiles: excludeFiles.map(String) })}
                    />
                  </Field>
                </FieldGrid>

                <GroupTitle>{msg('保留策略（cleanLogs）')}</GroupTitle>
                <FieldGrid>
                  <Field label={msg('保留天数')}>
                    <InputNumber min={0} value={state.retainDays} onChange={(value) => patch({ retainDays: Number(value ?? 0) })} />
                  </Field>
                  <Field label={msg('保留条数')}>
                    <InputNumber min={0} value={state.retainNum} onChange={(value) => patch({ retainNum: Number(value ?? 0) })} />
                  </Field>
                </FieldGrid>
              </>
            ),
          },
        ]}
      />

      <Field label={msg('样例日志（浏览器内预览多行合并与 JSON 路径提取）')} full>
        <Input.TextArea
          rows={3}
          value={sample}
          maxLength={8192}
          onChange={(e) => {
            setSample(e.target.value)
            setPreview('')
          }}
        />
        <Button disabled={!!problem || !sample.trim()} loading={run} onClick={() => setRun(true)}>
          {msg('预览解析结果')}
        </Button>
        {preview && <pre className="max-h-64 overflow-auto">{preview}</pre>}
      </Field>
      {problem ? (
        <div className="col-span-full mt-3">
          <Typography.Text type="danger">{problem}</Typography.Text>
        </div>
      ) : null}
    </>
  )
}
