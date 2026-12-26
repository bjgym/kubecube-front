import { describe, expect, it } from 'vitest'
import { environmentInputs, presetChanges } from './creation'
import type { EnvironmentVariable } from './types'

describe('environment input sources', () => {
  const field: EnvironmentVariable = { key: 'TOKEN', type: 'secret', label: 'test', credential_type: 'test', required: true }
  for (const group of [undefined, 'mesh']) {
    it('uses one explicit source for ' + (group || 'ungrouped') + ' credentials', () => {
      const schema = [{ ...field, group }]
      const both = { env_groups: ['mesh'], env_values: { TOKEN: 'mock' }, env_credential_refs: { TOKEN: 3 } }
      const manual = environmentInputs({ ...both, env_secret_sources: { TOKEN: 'manual' } }, schema)
      expect(Object.keys(manual.overrides)).toEqual(['TOKEN'])
      expect(Object.keys(manual.credentialRefs)).toHaveLength(0)
      const ref = environmentInputs(both, schema)
      expect(Object.keys(ref.credentialRefs)).toEqual(['TOKEN'])
      expect(Object.keys(ref.overrides)).toHaveLength(0)
      if (group) expect(environmentInputs({ ...both, env_groups: [] }, schema)).toEqual({ overrides: {}, credentialRefs: {} })
    })
  }
  it('reports line numbers and conflicts without showing values', () => {
    const parse = () => environmentInputs({ env_overrides: 'A=x\nredacted\nA=redacted\nTOKEN=redacted' }, [field])
    expect(parse).toThrow(/第 2 行.*第 3 行 A 重复.*第 4 行 TOKEN/)
    expect(parse).not.toThrow(/redacted/)
    expect(environmentInputs({ env_overrides: '#comment\nB=\nA=x=y' }, []).overrides).toEqual({ A: 'x=y', B: '' })
  })
  it('summarizes merge and replacement without hiding duplicate aliases', () => {
    const base = [
      { alias: 'db', mode: 'dedicated' as const },
      { alias: 'logs', mode: 'dedicated' as const },
    ]
    const edits = [base[0]!, { ...base[0]!, alias: 'sql' }]
    expect(presetChanges(base, edits, false)).toMatchObject({
      final: ['db', 'logs', 'sql'],
      overridden: ['db'],
      added: ['sql'],
      removed: [],
    })
    expect(presetChanges(base, [...edits, edits[1]!], true)).toMatchObject({ final: ['db', 'sql'], removed: ['logs'], duplicates: ['sql'] })
  })
})
