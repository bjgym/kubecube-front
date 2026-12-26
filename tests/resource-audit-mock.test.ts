import { auditLinkFilters } from '@/plugins/audit/AuditPage'
import { AxiosHeaders } from 'axios'
import { describe, expect, it } from 'vitest'
import { mockAdapter } from '@/api/mock/adapter'
import { auditExportCsv } from '@/domain/audit-query'

const call = (url: string, params: Record<string, unknown>, data?: unknown) =>
  mockAdapter({ url, params, data, method: data ? 'POST' : 'GET', headers: new AxiosHeaders() })

describe('audit and resource mock writes', () => {
  it('keeps exact event IDs separate from MCP receipts on deep links', () => {
    const entry = auditLinkFilters(
      '?eventRequestId=audit-2&requestId=mcp-1&userName=zhang.wei&groupUID=g&sessionUID=s&terminalSession=t&tool=list&startTime=10&endTime=99&responseStatus=403&sortAsc=true',
    )
    expect(entry).toMatchObject({
      filters: {
        eventRequestId: 'audit-2',
        userName: 'zhang.wei',
        extra: { requestId: 'mcp-1', tool: 'list', groupUID: 'g', sessionUID: 's', terminalSession: 't' },
        status: '403',
        rangeKey: 'custom',
      },
      custom: { startTime: 10, endTime: 99 },
      ascending: true,
    })
  })
  it('uses exactly the same audit filters for list, preview and export', async () => {
    const query = { eventRequestId: 'audit-7', responseClass: 'failed', userName: 'admin' }
    const result = await call('/api/v1/audit', query)
    expect(result.data.total).toBe(1)
    expect((await call('/api/v1/audit', { ...query, responseClass: 'success' })).data.total).toBe(0)
    const preview = await call('/api/v1/audit/export', { ...query, preview: true })
    expect(preview.data).toMatchObject({ total: 1, exported: 1, truncated: false })
    const exported = await call('/api/v1/audit/export', query)
    const csv = await auditExportCsv({ data: exported.data, contentType: 'text/csv' })
    expect(csv.split('\n')).toHaveLength(2)
    expect(csv).toContain('audit-7,admin')
  })
  it('never creates during preview and detects an existing name at the target scope', async () => {
    const endpoint = '/api/v1/cube/extend/clusters/production-shanghai/yaml/deploy'
    const item = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'resource-mock', namespace: 'resource-regression' } }
    const request = { objects: [item] }
    await call(endpoint, { dryRun: true }, request)
    await call(endpoint, {}, request)
    await expect(call(endpoint, {}, request)).rejects.toMatchObject({ response: { status: 409 } })
  })
})
