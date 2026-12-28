import { useMessage } from '@/shell/i18n/messages'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Radio, Select } from 'antd'
import { ApiError, request } from '@/api/http'
import { confirmedTest, savedChannels, testReceipt, type Phase } from '@/domain/alert-test'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import type { AlertTarget } from './AlertScope'

interface Attempt extends ReturnType<typeof testReceipt> {
  label: string
  key: string
}

export function SavedChannelTest({ item, scope, disabled }: { item: KubeResource; scope: AlertTarget; disabled: boolean }) {
  const msg = useMessage()

  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<number>()
  const [phase, setPhase] = useState<Phase>('firing')
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false)
  const [attempts, setAttempts] = useState<Attempt[]>([])
  const [clock, setClock] = useState(Date.now)
  const sending = useRef(false)
  const choices = savedChannels(item, scope)
  const selected = selection === undefined ? undefined : choices[selection]
  const key = String(selection) + '/' + phase
  const until = attempts.find((item) => item.key === key)?.cooldown || 0
  useEffect(() => {
    if (!open || until <= clock) return
    const id = window.setTimeout(() => setClock(Date.now()), until - Date.now() + 50)
    return () => window.clearTimeout(id)
  }, [open, until, clock])
  const cooling = until > clock
  const allowed = !disabled && !pending && !cooling && selected && confirm === selected.target.config
  const close = () => {
    if (sending.current) return
    setOpen(false)
    setSelection(undefined)
    setConfirm('')
    setPhase('firing')
  }
  const send = async () => {
    if (!allowed || !selected || sending.current) return
    const data = confirmedTest(selected, phase, confirm)
    if (!data) return
    sending.current = true
    setPending(true)
    setConfirm('')
    const finish = (value: unknown, failed: boolean) => {
      const label = selected.label + ' · ' + (phase === 'resolved' ? msg('恢复') : msg('告警'))
      const receipt = testReceipt(data, value, failed)
      setAttempts((prev) => [{ key, label, ...receipt }, ...prev.filter((item) => item.key !== key)])
    }
    try {
      const value = await request({
        url: '/api/v1/cube/alerts/test',
        method: 'POST',
        headers: { 'X-KubeCube-Alert-Test': 'confirm' },
        data,
        silent: true,
      })
      finish(value, false)
    } catch (error) {
      finish(error instanceof ApiError ? error.data : undefined, true)
    } finally {
      sending.current = false
      setPending(false)
    }
  }
  return (
    <>
      <Button
        type="link"
        size="small"
        disabled={disabled}
        onClick={() => {
          setOpen(true)
          setClock(Date.now())
        }}
      >
        {msg('渠道试发')}
      </Button>
      <Modal
        open={open}
        title={msg('试发已保存的通知渠道')}
        onCancel={close}
        onOk={() => void send()}
        okText={msg('确认试发')}
        cancelText={msg('关闭')}
        confirmLoading={pending}
        closable={!pending}
        keyboard={!pending}
        maskClosable={false}
        okButtonProps={{ disabled: !allowed }}
        cancelButtonProps={{ disabled: pending }}
      >
        <div className="grid gap-3 [overflow-wrap:anywhere]">
          <div>
            {msg('集群')} {scope.cluster} {msg('· 命名空间')} {scope.namespace}
            <br />
            {msg('配置')} <strong>{item.metadata.name}</strong> {msg('· 版本')} {item.metadata.resourceVersion || msg('未知')}
          </div>
          {!choices.length ? (
            <Alert
              type="warning"
              message={msg('没有可试发的已保存渠道')}
              description={msg('请确认配置版本、命名空间和接收人名称有效，保存企业微信、邮件或 Webhook 渠道后刷新列表。')}
            />
          ) : (
            <>
              <Alert
                type="warning"
                message={msg('确认后将向选中渠道的实际接收人发送测试消息')}
                description={msg('每次仅发送所选的一种通知。平台管理员需要事先批准当前用户、版本与渠道，同类试发间隔至少一分钟。')}
              />
              <Select
                aria-label={msg('已保存的接收人与渠道')}
                className="w-full min-w-0"
                disabled={pending}
                value={selection}
                placeholder={msg('选择接收人和渠道')}
                options={choices.map((o, value) => ({ label: o.label, value }))}
                onChange={(value) => {
                  setSelection(value)
                  setPhase('firing')
                  setConfirm('')
                }}
              />
              {selected && (
                <>
                  <Radio.Group
                    value={phase}
                    disabled={pending}
                    onChange={(event) => {
                      setPhase(event.target.value)
                      setConfirm('')
                    }}
                  >
                    <Radio value="firing">{msg('告警通知')}</Radio>
                    <Radio value="resolved" disabled={!selected.allowRecovery}>
                      {msg('恢复通知')}
                    </Radio>
                  </Radio.Group>
                  {!selected.allowRecovery && <span>{msg('此渠道未开启恢复通知。')}</span>}
                  {cooling ? (
                    <span>
                      {msg('本次试发已登记，请在')} {formatDate(until, true)} {msg('后再操作。')}
                    </span>
                  ) : (
                    <label>
                      {msg('输入配置名称「')}
                      {item.metadata.name}
                      {msg('」以确认试发')}
                      <Input
                        autoComplete="off"
                        aria-label={msg('确认试发的配置名称')}
                        disabled={pending}
                        value={confirm}
                        onChange={(event) => setConfirm(event.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
            </>
          )}
          {attempts.map((a) => (
            <Alert
              key={a.key}
              type={a.status === 'accepted' ? 'success' : a.status === 'simulated' ? 'info' : 'warning'}
              message={a.label + ' · ' + formatDate(a.time, true)}
              description={a.message}
            />
          ))}
        </div>
      </Modal>
    </>
  )
}
