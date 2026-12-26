import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScopeContext } from '@/shell/scope-service'
import { NavActionItem } from '@/plugins/shared'

afterEach(cleanup)

it.each(['yaml', 'shell'])('waits for an explicitly verified cluster before invoking %s', (action) => {
  const invoke = vi.fn()
  const ctx = { actions: { has: () => true, invoke } }
  const renderWith = (change: Record<string, unknown>) => {
    const state = { initialized: true, cluster: 'member-a', loading: false, ...change }
    const scope = { list: () => state, subscribe: () => () => {} }
    return (
      <ScopeContext.Provider value={scope as never}>
        <NavActionItem navProps={{} as never} ctx={ctx as never} action={action} label={action} />
      </ScopeContext.Provider>
    )
  }
  const page = render(renderWith({ initialized: false }))
  const target = screen.getByRole('button', { name: action }) as HTMLButtonElement
  for (const invalid of [{ initialized: false }, { loading: true }, { cluster: '' }, { replacement: 'member-b' }, { error: 'offline' }]) {
    page.rerender(renderWith(invalid))
    expect(target.disabled).toBe(true)
    fireEvent.click(target)
  }
  expect(invoke).not.toHaveBeenCalled()
  page.rerender(renderWith({}))
  expect(target.disabled).toBe(false)
  fireEvent.click(target)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(action)
})
