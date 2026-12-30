import { expect, it } from 'vitest'
import { completedSessions } from './run-sessions'

it('resumes only the latest finished turn of a matching CLI session', () => {
  const task = { cli_name: 'dsh', session_id: 'one', status: 'passed' }
  const next = { ...task, session_id: 'two', status: 'failed' }
  const other = { ...task, cli_name: 'codex' }
  const unsupported = { ...task, cli_name: 'shell' }
  const history = [
    unsupported,
    { ...task, status: 'queued' },
    task,
    next,
    { ...next, status: 'passed' },
    other,
    { ...task, session_id: undefined },
  ]
  expect(completedSessions(history)).toEqual([next, other])
  expect(completedSessions(history, 'dsh')).toEqual([next])
})
