const resumableCLIs = new Set(['dsh', 'codex', 'claude', 'gemini', 'opencode'])

interface HistoricalTask {
  cli_name: string
  session_id?: string
  status: string
}

export function completedSessions<T extends HistoricalTask>(runs: T[] = [], cli?: string): (T & { session_id: string })[] {
  // The newest turn determines whether the session is available.
  const seen = new Set<string>()
  return runs.filter((run): run is T & { session_id: string } => {
    if (!run.session_id || !resumableCLIs.has(run.cli_name) || (cli && run.cli_name !== cli)) return false
    const key = JSON.stringify([run.cli_name, run.session_id])
    if (seen.has(key)) return false
    seen.add(key)
    return !['running', 'queued'].includes(run.status)
  })
}
