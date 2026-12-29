import { useMessage } from '@/shell/i18n/messages'
import { Form, Input, InputNumber, Select, Switch } from 'antd'
import { workloadKinds, exposureModes, type ComponentForm } from '../domain/blueprint'
import type { AppProjectItem } from '../domain/types'

/** Nested fields are relative to the application's projects Form.List. */
export function BlueprintComponentFields({ index }: { index: number }) {
  const msg = useMessage()
  const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ label: msg(label), value }))
  const form = Form.useFormInstance<{ projects: ComponentForm[] }>()
  const kind = Form.useWatch((v) => v.projects?.[index]?.workload_kind, form) ?? 'service'
  const phase = Form.useWatch((v) => v.projects?.[index]?.hook?.phase, form) ?? 'pre'
  const batch = kind === 'cronjob' || kind === 'hook_job'
  const changeKind = (value: AppProjectItem['workload_kind']) => {
    form.setFieldValue(['projects', index, 'exposure_mode'], value === 'service' ? 'internal' : 'none')
    if (value !== 'service') form.setFieldValue(['projects', index, 'port_override'], 0)
    if (value === 'cronjob')
      form.setFieldValue(['projects', index, 'cron_job'], {
        schedule: '',
        time_zone: 'UTC',
        concurrency_policy: 'Forbid',
        starting_deadline_seconds: 0,
        suspend: false,
      })
    if (value === 'hook_job')
      form.setFieldValue(['projects', index, 'hook'], { phase: 'pre', timeout_seconds: 120, retry: 0, irreversible: false })
  }
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Form.Item label={msg('运行类型')} name={[index, 'workload_kind']} rules={[{ required: true }]}>
          <Select options={options(workloadKinds)} onChange={changeKind} />
        </Form.Item>
        {kind === 'service' && (
          <>
            <Form.Item name={[index, 'exposure_mode']} label={msg('访问入口')} rules={[{ required: true }]}>
              <Select options={options(exposureModes)} />
            </Form.Item>
            <Form.Item name={[index, 'port_override']} label={msg('端口覆盖')} tooltip={msg('填 0 继承项目端口')}>
              <InputNumber className="w-full" min={0} max={65535} precision={0} />
            </Form.Item>
          </>
        )}
        {!batch && (
          <Form.Item name={[index, 'replicas']} label={msg('副本数')} tooltip={msg('填 0 暂停运行，留空使用 1')}>
            <InputNumber min={0} precision={0} className="w-full" placeholder="1" />
          </Form.Item>
        )}
        {kind === 'cronjob' && (
          <>
            <Form.Item
              name={[index, 'cron_job', 'schedule']}
              label={msg('Cron 表达式')}
              rules={[{ required: true, message: msg('请填写五段 Cron 表达式') }]}
            >
              <Input placeholder="0 3 * * *" />
            </Form.Item>
            <Form.Item name={[index, 'cron_job', 'time_zone']} label={msg('时区')}>
              <Input placeholder="UTC" />
            </Form.Item>
            <Form.Item name={[index, 'cron_job', 'concurrency_policy']} label={msg('并发策略')}>
              <Select options={options({ Forbid: '禁止并发', Allow: '允许并发', Replace: '替换上次任务' })} />
            </Form.Item>
            <Form.Item
              name={[index, 'cron_job', 'starting_deadline_seconds']}
              label={msg('补跑期限（秒）')}
              tooltip={msg('填 0 表示不限制')}
            >
              <InputNumber min={0} precision={0} className="w-full" />
            </Form.Item>
            <Form.Item name={[index, 'cron_job', 'suspend']} label={msg('暂停调度')} valuePropName="checked">
              <Switch />
            </Form.Item>
          </>
        )}
        {kind === 'hook_job' && (
          <>
            <Form.Item name={[index, 'hook', 'phase']} label={msg('执行时机')} rules={[{ required: true }]}>
              <Select options={options({ pre: '部署前迁移', post: '部署后冒烟' })} />
            </Form.Item>
            <Form.Item name={[index, 'hook', 'timeout_seconds']} label={msg('超时（秒）')} rules={[{ required: true }]}>
              <InputNumber min={1} precision={0} className="w-full" />
            </Form.Item>
            {phase === 'post' ? (
              <Form.Item name={[index, 'hook', 'retry']} label={msg('重试次数')}>
                <InputNumber min={0} precision={0} className="w-full" />
              </Form.Item>
            ) : (
              <>
                <Form.Item
                  name={[index, 'hook', 'migration_id']}
                  label={msg('迁移标识')}
                  rules={[{ required: true, message: msg('请输入唯一迁移标识') }]}
                  tooltip={msg('部署前迁移禁止自动重试')}
                >
                  <Input placeholder="orders-001" />
                </Form.Item>
                <Form.Item name={[index, 'hook', 'irreversible']} label={msg('不可逆迁移')} valuePropName="checked">
                  <Switch />
                </Form.Item>
              </>
            )}
            <Form.Item
              name={[index, 'script_sha256']}
              className="sm:col-span-2"
              label={msg('脚本 SHA-256')}
              rules={[{ required: true, pattern: /^[a-f0-9]{64}$/, message: msg('请输入 64 位小写十六进制摘要') }]}
            >
              <Input className="font-mono" />
            </Form.Item>
          </>
        )}
      </div>
      {!batch && (
        <div className="grid gap-2 md:grid-cols-2">
          <Form.Item name={[index, 'liveness_json']} label={msg('存活检查命令（可选）')}>
            <Input className="font-mono" placeholder='["/app/check", "--live"]' />
          </Form.Item>
          <Form.Item name={[index, 'validation_json']} label={msg('验证任务命令（可选）')}>
            <Input className="font-mono" placeholder='["/app/check", "--verify"]' />
          </Form.Item>
        </div>
      )}
    </>
  )
}
