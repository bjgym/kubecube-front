import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, message } from 'antd'
import { useState } from 'react'
import { createAIEnvironment, getAIEnvironmentOptions } from '@/api/agent-environment'
import { aiEnvironmentQueryKey, aiEnvironmentTtlChoices } from '@/domain/agent-environment'
import { dnsHint, dnsLabel, errorMessage } from '../domain/helpers'

export function AIEnvironmentDialog({ cluster, namespaces, onClose }: { cluster: string; namespaces: string[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [namespace, setNamespace] = useState(namespaces[0] || '')
  const [name, setName] = useState('')
  const [duration, setDuration] = useState<number>()
  const options = useQuery({
    queryKey: ['agentenv', 'ai-environment-options', cluster, namespace],
    queryFn: ({ signal }) => getAIEnvironmentOptions({ cluster, namespace }, signal),
    enabled: Boolean(cluster && namespace),
    staleTime: 30_000,
  })
  const choices = options.data ? aiEnvironmentTtlChoices(options.data.maxTTLSeconds, options.data.unlimitedAllowed === true) : []
  const ttlSeconds =
    choices.find((choice) => choice.seconds === (duration ?? options.data?.defaultTTLSeconds))?.seconds ?? choices[0]?.seconds
  const validName = dnsLabel.test(name.trim())
  const canCreate = validName && namespaces.includes(namespace) && Boolean(ttlSeconds) && !options.isError
  const create = useMutation({
    mutationFn: () => createAIEnvironment({ cluster, namespace, name: name.trim(), ttlSeconds }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(cluster, namespace) })
      void message.success('正在准备 AI 工作环境')
      onClose()
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const submit = () => {
    if (canCreate && !create.isPending) create.mutate()
  }

  return (
    <Modal
      open
      title="新建 AI 工作环境"
      onCancel={onClose}
      onOk={submit}
      okText="创建"
      cancelText="取消"
      confirmLoading={create.isPending}
      okButtonProps={{ disabled: !canCreate }}
      data-test="ai-environment-dialog"
    >
      <Form layout="vertical" disabled={create.isPending} onFinish={submit}>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-weak">
          <span>
            集群 <strong>{cluster}</strong>
          </span>
          {namespaces.length === 1 ? (
            <span>
              命名空间 <strong>{namespace}</strong>
            </span>
          ) : null}
        </div>
        <Form.Item
          label="环境名称"
          htmlFor="ai-environment-name"
          required
          validateStatus={name && !validName ? 'error' : undefined}
          help={name && !validName ? dnsHint : undefined}
        >
          <Input
            id="ai-environment-name"
            aria-label="环境名称"
            data-test="ai-environment-name"
            value={name}
            placeholder="例如 ai-dev"
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
        {namespaces.length > 1 ? (
          <Form.Item label="命名空间" htmlFor="ai-environment-namespace" required>
            <Select
              id="ai-environment-namespace"
              value={namespace}
              options={namespaces.map((value) => ({ value, label: value }))}
              onChange={(value) => {
                setNamespace(value)
                setDuration(undefined)
              }}
            />
          </Form.Item>
        ) : null}
        <Form.Item
          label="有效期"
          htmlFor="ai-environment-ttl"
          required
          extra={ttlSeconds > 0 ? '到期后自动停用并回收运行环境。' : undefined}
        >
          <Select
            id="ai-environment-ttl"
            value={ttlSeconds}
            loading={options.isLoading}
            disabled={options.isLoading || options.isError || create.isPending}
            options={choices.map((choice) => ({ value: choice.seconds, label: choice.label }))}
            onChange={setDuration}
          />
        </Form.Item>
        {options.isError ? (
          <Alert
            type="error"
            showIcon
            title="无法读取有效期选项"
            description={errorMessage(options.error)}
            action={
              <Button size="small" loading={options.isFetching} onClick={() => void options.refetch()}>
                重试
              </Button>
            }
          />
        ) : null}
      </Form>
    </Modal>
  )
}
