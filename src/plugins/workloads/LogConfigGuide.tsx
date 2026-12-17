import { Button, Collapse, Input, InputNumber, Select, Switch, Typography } from 'antd'
import { Minus, Plus } from 'lucide-react'
import { Field, FieldGrid, GroupTitle, RowGrid } from '@/shell/components/primitives.tsx'
import { logConfigProblem, type LogConfigForm } from '@/domain/logconfig-form'

/**
 * Creating a LogConfig was bare YAML with `spec: {}`, which the service accepts
 * as "collect stdout with the defaults": the operator receives a configuration
 * they did not describe and cannot see. The wizard asks the seven groups the
 * Vue one asked, and answers with a spec the serializer already understands.
 */
export function LogConfigGuide({ state, onChange }: { state: LogConfigForm; onChange: (next: LogConfigForm) => void }) {
  const patch = (next: Partial<LogConfigForm>) => onChange({ ...state, ...next })
  const problem = logConfigProblem(state)
  return (
    <>
      <FieldGrid>
        <Field label="采集类型">
          <Select
            value={state.type}
            options={[
              { label: '容器标准输出（stdout）', value: 'dockerStdout' },
              { label: '容器内日志文件', value: 'k8sLogfile' },
            ]}
            onChange={(type) => patch({ type })}
          />
        </Field>
        {state.type === 'k8sLogfile' ? (
          <>
            <Field label="文件路径">
              <Input value={state.path} placeholder="/var/log/app.log" onChange={(event) => patch({ path: event.target.value })} />
            </Field>
            <Field label="容器名（可选）">
              <Input
                value={state.containerName}
                placeholder="留空表示匹配全部容器"
                onChange={(event) => patch({ containerName: event.target.value })}
              />
            </Field>
          </>
        ) : null}
      </FieldGrid>

      <GroupTitle>对象选择器（labelSelector）</GroupTitle>
      {state.labelSelector.map((row, index) => (
        <RowGrid className="mb-2" key={`sel-${index}`}>
          <Input
            value={row.key}
            placeholder="标签键"
            onChange={(event) =>
              patch({ labelSelector: state.labelSelector.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
            }
          />
          <Input
            value={row.value}
            placeholder="标签值，多个用逗号分隔"
            onChange={(event) =>
              patch({ labelSelector: state.labelSelector.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
            }
          />
          <Button
            type="text"
            danger
            icon={<Minus size={14} />}
            aria-label="删除选择器"
            onClick={() => patch({ labelSelector: state.labelSelector.filter((_item, i) => i !== index) })}
          />
        </RowGrid>
      ))}
      <Button icon={<Plus size={14} />} onClick={() => patch({ labelSelector: [...state.labelSelector, { key: 'app', value: '' }] })}>
        添加选择器
      </Button>

      <Collapse
        size="small"
        className="mt-3"
        items={[
          {
            key: 'advanced',
            label: '解析、过滤与保留（可选）',
            children: (
              <>
                <GroupTitle>匹配字段（matchFields）</GroupTitle>
                {state.matchFields.map((row, index) => (
                  <RowGrid className="mb-2" key={`match-${index}`}>
                    <Input
                      value={row.key}
                      placeholder="匹配字段名，例如 app"
                      onChange={(event) =>
                        patch({
                          matchFields: state.matchFields.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)),
                        })
                      }
                    />
                    <Input
                      value={row.value}
                      placeholder="匹配值，多个值用逗号分隔"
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
                      aria-label="删除匹配字段"
                      onClick={() => patch({ matchFields: state.matchFields.filter((_item, i) => i !== index) })}
                    />
                  </RowGrid>
                ))}
                <Button icon={<Plus size={14} />} onClick={() => patch({ matchFields: [...state.matchFields, { key: 'app', value: '' }] })}>
                  添加匹配字段
                </Button>

                <GroupTitle>解析字段（fields）</GroupTitle>
                {state.fields.map((row, index) => (
                  <RowGrid className="mb-2" key={`field-${index}`}>
                    <Input
                      value={row.key}
                      placeholder="字段名，例如 level"
                      onChange={(event) =>
                        patch({ fields: state.fields.map((item, i) => (i === index ? { ...item, key: event.target.value } : item)) })
                      }
                    />
                    <Input
                      value={row.value}
                      placeholder="取值表达式，例如 json.level"
                      onChange={(event) =>
                        patch({ fields: state.fields.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })
                      }
                    />
                    <Button
                      type="text"
                      danger
                      icon={<Minus size={14} />}
                      aria-label="删除解析字段"
                      onClick={() => patch({ fields: state.fields.filter((_item, i) => i !== index) })}
                    />
                  </RowGrid>
                ))}
                <Button icon={<Plus size={14} />} onClick={() => patch({ fields: [...state.fields, { key: 'level', value: '' }] })}>
                  添加解析字段
                </Button>

                <GroupTitle>多行合并与忽略规则</GroupTitle>
                <FieldGrid>
                  <Field label="开启多行合并">
                    <Switch checked={state.multilineActive} onChange={(multilineActive) => patch({ multilineActive })} />
                  </Field>
                  {state.multilineActive ? (
                    <Field label="起始行正则">
                      <Input
                        value={state.multilinePattern}
                        placeholder={'^\\d{4}-\\d{2}-\\d{2}'}
                        onChange={(event) => patch({ multilinePattern: event.target.value })}
                      />
                    </Field>
                  ) : null}
                  <Field label="忽略早于（ignoreOlder）">
                    <Input value={state.ignoreOlder} placeholder="6h" onChange={(event) => patch({ ignoreOlder: event.target.value })} />
                  </Field>
                  <Field label="排除文件" full>
                    <Select
                      mode="tags"
                      value={state.excludeFiles}
                      placeholder="输入文件名后回车，例如 /var/log/app.log.1"
                      onChange={(excludeFiles) => patch({ excludeFiles: excludeFiles.map(String) })}
                    />
                  </Field>
                </FieldGrid>

                <GroupTitle>保留策略（cleanLogs）</GroupTitle>
                <FieldGrid>
                  <Field label="保留天数">
                    <InputNumber min={0} value={state.retainDays} onChange={(value) => patch({ retainDays: Number(value ?? 0) })} />
                  </Field>
                  <Field label="保留条数">
                    <InputNumber min={0} value={state.retainNum} onChange={(value) => patch({ retainNum: Number(value ?? 0) })} />
                  </Field>
                </FieldGrid>
              </>
            ),
          },
        ]}
      />

      {problem ? (
        <div className="col-span-full mt-3">
          <Typography.Text type="danger">{problem}</Typography.Text>
        </div>
      ) : null}
    </>
  )
}
