import { describe, it, expect, vi } from 'vitest'
import { exampleYaml, runYamlBatch, yamlItems, yamlResultLink } from '@/domain/yaml-create'
import type { KubeResource } from '@/types/api'

const doc = (name: string) => 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ' + name + '\n'
describe('YAML create batches', () => {
  it('uses the entry type and requires an explicit space in all-space mode', () => {
    const example = exampleYaml('deployments', '')
    expect(example).not.toContain('default')
    expect(yamlItems(example, '')[0]).toMatchObject({ kind: 'Deployment', problem: expect.stringContaining('namespace') })
    expect(yamlItems(example, 'shop')[0]?.object?.metadata.namespace).toBe('shop')
    expect(yamlItems('apiVersion: v1\nkind: Namespace\nmetadata:\n  name: demo', 'shop')[0]?.object?.metadata.namespace).toBeUndefined()
  })
  it('identifies invalid and duplicate documents by source line', () => {
    const rows = yamlItems(doc('a') + '---\n' + doc('a') + '---\nkind: [', 'shop')
    expect(rows[0]).toMatchObject({ line: 1, index: 1 })
    expect(rows[1]).toMatchObject({ line: 5, index: 2, problem: expect.stringContaining('重复') })
    expect(rows[2]?.problem).toBeTruthy()
  })
  it('retains successful object links, retries only failures after edits and new dry run', async () => {
    const draft = ['a', 'b', 'c'].map(doc).join('---\n')
    const rows = yamlItems(draft, 'shop')
    const send = vi.fn(async (_resource: KubeResource, _check: boolean) => {})
    const dry = await runYamlBatch(rows, [], true, send)
    expect(dry.every((item) => !item.created)).toBe(true)
    send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('second failed'))
    const results = await runYamlBatch(rows, [], false, send)
    expect(results.map((r) => r.created)).toEqual([true, false, true])
    expect(results[1]?.error).toBe('second failed')
    expect(yamlResultLink(results[2]!.item, '?cluster=c&namespace=elsewhere')).toBe('/control/configmaps/c/info?cluster=c&namespace=shop')
    const corrected = yamlItems(draft.replace('name: b', 'name: b\ndata: {enabled: "true"}'), 'shop')
    send.mockClear()
    await runYamlBatch(corrected, results, true, send)
    await runYamlBatch(corrected, results, false, send)
    expect(send.mock.calls.map(([item, dry]) => [item.metadata.name, dry])).toEqual([
      ['b', true],
      ['b', false],
    ])
  })
})
