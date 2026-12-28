import { msg } from '@/shell/i18n/messages'
import { resourceApi, type ResourceContext, type ResourceDefinition } from '@/api/resource'
import type { KubeResource } from '@/types/api'

// Each request uses a stable order. Surface interrupted pagination instead of
// reporting a partial result as "no matching Pods".
export async function readResourcePages(definition: ResourceDefinition, context: ResourceContext, signal?: AbortSignal) {
  const rows: KubeResource[] = []
  const pageSize = 500
  for (let pageNum = 1; ; pageNum++) {
    signal?.throwIfAborted()
    const page = await resourceApi.list(
      definition,
      context,
      { pageNum, pageSize, sortName: 'metadata.name', sortOrder: 'asc', sortFunc: 'string' },
      { silent: true },
    )
    signal?.throwIfAborted()
    const batch = page.items || []
    if (
      pageNum > 1 &&
      (!batch.length ||
        (rows[0]?.metadata.name === batch[0]?.metadata.name && rows[0]?.metadata.namespace === batch[0]?.metadata.namespace))
    )
      throw new Error(msg('分页结果不完整，请刷新后重试'))
    rows.push(...batch)
    if (rows.length >= (page.total ?? rows.length)) return rows
  }
}
