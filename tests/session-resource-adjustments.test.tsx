import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SessionResourceAdjustments } from '@/plugins/agent/views/SessionResourceAdjustments'
import type { AgentTargetObject } from '@/types/agent'
import type { SessionPermissions } from '@/types/agent-session-unified'

afterEach(cleanup)

const checkout: AgentTargetObject = {
  apiVersion: 'v1',
  kind: 'Pod',
  namespace: 'shop',
  name: 'checkout',
  uid: 'pod-uid',
}
const worker: AgentTargetObject = {
  apiVersion: 'v1',
  kind: 'Pod',
  namespace: 'shop',
  name: 'worker',
  uid: 'worker-uid',
}
const rows = [
  { group: '', kind: 'Pod', operation: 'get', label: '查看' },
  { group: '', kind: 'Pod', operation: 'logs', label: '查看日志' },
  { group: '', kind: 'Pod', operation: 'exec', label: '执行命令' },
]
const permissions: SessionPermissions = {
  operations: [{ group: '', kind: 'Pod', operations: ['get', 'logs'] }],
}

function byTest(name: string): HTMLElement {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!(element instanceof HTMLElement)) throw new Error(`Missing [data-test="${name}"]`)
  return element
}

function renderAdjustments(value: SessionPermissions = permissions) {
  let saved: SessionPermissions | undefined
  const onChange = (next: SessionPermissions) => {
    saved = next
  }
  render(
    <SessionResourceAdjustments
      permissions={value}
      onChange={onChange}
      cluster="dev"
      resources={[checkout, worker]}
      rows={rows}
      renderSessionApproval={(row) => (row.operation === 'logs' ? '人工审批' : '自动批准')}
    />,
  )
  return () => saved
}

it('resolves a typed name to its UID and adds only enabled operations', async () => {
  const onChange = renderAdjustments()
  expect(byTest('session-resource-additions')).toBeTruthy()
  expect(byTest('session-resource-restrictions')).toBeTruthy()

  fireEvent.click(byTest('session-resource-additions-add'))
  fireEvent.mouseDown(screen.getByLabelText('资源类型'))
  const option = await waitFor(() => {
    const match = Array.from(document.querySelectorAll('.ant-select-item-option-content')).find((node) => node.textContent === 'Pod')
    if (!match) throw new Error('Pod option not found')
    return match
  })
  fireEvent.click(option)

  fireEvent.change(screen.getByLabelText('资源名称'), { target: { value: 'checkout' } })
  fireEvent.click(screen.getByRole('button', { name: '按名称解析 UID' }))
  expect((screen.getByLabelText('对象 UID') as HTMLInputElement).value).toBe('pod-uid')
  expect((screen.getByLabelText('选择操作 执行命令') as HTMLInputElement).disabled).toBe(true)
  expect(screen.getAllByText('会话审批').length).toBeGreaterThan(0)
  expect(screen.getAllByText('人工审批')).toHaveLength(1)
  fireEvent.click(screen.getByLabelText('选择操作 查看日志'))
  expect(screen.getAllByText('人工审批')).toHaveLength(2)
  fireEvent.click(byTest('session-resource-additions-save'))

  expect(onChange()).toEqual({
    operations: permissions.operations,
    additions: [
      {
        cluster: 'dev',
        target: {
          apiVersion: 'v1',
          kind: 'Pod',
          namespace: 'shop',
          name: 'checkout',
          uid: 'pod-uid',
        },
        operations: ['logs'],
      },
    ],
  })
})

it('keeps both lists and changes a restriction to another enabled operation', () => {
  const seeded: SessionPermissions = {
    operations: permissions.operations,
    additions: [{ cluster: 'dev', target: checkout, operations: ['get'] }],
    restrictions: [{ cluster: 'dev', target: worker, operations: ['logs'] }],
  }
  const onChange = renderAdjustments(seeded)
  expect(byTest('session-resource-additions-list')).toBeTruthy()
  expect(byTest('session-resource-restrictions-list')).toBeTruthy()

  fireEvent.click(byTest('session-resource-restrictions-edit-0'))
  expect((screen.getByLabelText('选择操作 执行命令') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText('选择操作 查看日志') as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByLabelText('选择操作 查看日志'))
  fireEvent.click(screen.getByLabelText('选择操作 查看'))
  fireEvent.click(byTest('session-resource-restrictions-save'))

  expect(onChange()).toEqual({
    ...seeded,
    restrictions: [{ cluster: 'dev', target: worker, operations: ['get'] }],
  })
})

it('clears one group with an explicit empty array without touching the other group', async () => {
  const seeded: SessionPermissions = {
    operations: permissions.operations,
    additions: [{ cluster: 'dev', target: checkout, operations: ['get'] }],
    restrictions: [{ cluster: 'dev', target: worker, operations: ['logs'] }],
  }
  const onChange = renderAdjustments(seeded)

  fireEvent.click(byTest('session-resource-restrictions-remove-0'))
  fireEvent.click(await screen.findByRole('button', { name: '确认移除' }))

  expect(onChange()).toEqual({
    ...seeded,
    restrictions: [],
  })
})

it('keeps every operation locked when no type switch authorizes it', async () => {
  renderAdjustments({ operations: [] })
  fireEvent.click(byTest('session-resource-additions-add'))
  fireEvent.mouseDown(screen.getByLabelText('资源类型'))
  const option = await waitFor(() => {
    const match = Array.from(document.querySelectorAll('.ant-select-item-option-content')).find((node) => node.textContent === 'Pod')
    if (!match) throw new Error('Pod option not found')
    return match
  })
  fireEvent.click(option)
  expect((screen.getByLabelText('选择操作 查看') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText('选择操作 查看日志') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText('选择操作 执行命令') as HTMLInputElement).disabled).toBe(true)
})
