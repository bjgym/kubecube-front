import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(repoRoot, 'scripts', 'check-ui-contract.mjs')
const roots: string[] = []

function fixture(component: string): string {
  const root = mkdtempSync(join(tmpdir(), 'kubecube-ui-contract-'))
  roots.push(root)
  mkdirSync(join(root, 'src', 'shell'), { recursive: true })
  writeFileSync(
    join(root, 'src', 'shell', 'tokens.css'),
    ':root {\n  --color-accent: #000000;\n}\n\nhtml.dark {\n  --color-accent: #ffffff;\n}\n',
  )
  writeFileSync(join(root, 'src', 'sample.tsx'), component)
  return root
}

function check(root: string) {
  return spawnSync(process.execPath, [script, root], { encoding: 'utf8' })
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('the UI contract checker', () => {
  it('accepts a clean component that reads roles through utilities', () => {
    const result = check(fixture('export const Clean = () => <div className="text-ink">ok</div>\n'))
    expect(result.status, result.stderr).toBe(0)
  })

  it('rejects a colour literal in a className', () => {
    // The rule used to iterate an always-empty list because of a broken
    // `walk(...) && [] || walk(...)` expression, so this negative case passed
    // the gate silently.
    const result = check(fixture('export const Bad = () => <div className="bg-[#ff0000]" />\n'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('puts the literal #ff0000 in a className')
  })

  it('rejects a colour literal in an inline style', () => {
    const result = check(fixture("export const Bad = () => <div style={{ background: '#abcdef' }} />\n"))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('puts the literal #abcdef in an inline style')
  })
})
