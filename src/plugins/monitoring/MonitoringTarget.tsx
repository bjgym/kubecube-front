import { msg, useMessage } from '@/shell/i18n/messages'
import { useQueries } from '@tanstack/react-query'
import { Alert, Button, Typography } from 'antd'
import { monitorApi } from '@/api/observability'
import { queryStep } from '@/domain/dashboard/prometheus'
import { formatDate } from '@/utils/format'
import { userFacingError } from '../shared'

interface Target {
  panelId: string
  targetIndex: number
  query: string
  instant: boolean
}

// Keep a failed target's cache and retry independent from its siblings.
// Include the target index because each series owns its legend and table column.
export function usePromTargets(prefix: string[], targets: Target[], rangeMinutes: number, refreshMs: number, enabled: boolean) {
  return useQueries({
    queries: targets.map((target) => ({
      queryKey: [...prefix, rangeMinutes, target],
      queryFn: async () => {
        const end = Math.floor(Date.now() / 1000)
        const start = end - rangeMinutes * 60
        const result = await (target.instant
          ? monitorApi.query({ query: target.query, time: end })
          : monitorApi.queryRange({ query: target.query, start, end, step: queryStep(rangeMinutes * 60000) }))
        const payload = result as { status?: string; error?: string }
        if (payload?.status === 'error') throw new Error(payload.error || msg('指标查询失败'))
        return result
      },
      enabled,
      retry: false,
      refetchInterval: refreshMs || (false as const),
    })),
  })
}
export type TargetResult = ReturnType<typeof usePromTargets>[number]
export function TargetStatus({ target, label, showLabel = true }: { target: TargetResult; label: string; showLabel?: boolean }) {
  const msg = useMessage()

  return (
    <>
      {target.isError ? (
        <Alert
          className="!my-2 !flex-wrap gap-y-2 [overflow-wrap:anywhere]"
          classNames={{ actions: 'basis-full !ms-0 text-right' }}
          type="warning"
          showIcon
          message={label + (' ' + msg('加载失败'))}
          description={userFacingError(target.error)}
          action={
            <Button size="small" loading={target.isFetching} onClick={() => void target.refetch()}>
              {msg('仅重试此项')}
            </Button>
          }
        />
      ) : null}
      <Typography.Text className="block !text-xs [overflow-wrap:anywhere]" type="secondary">
        {showLabel ? label + ' · ' : ''}
        {target.dataUpdatedAt
          ? msg('上次成功') + ' ' + formatDate(new Date(target.dataUpdatedAt).toISOString(), true)
          : target.isPending
            ? msg('加载中')
            : msg('尚无成功数据')}
      </Typography.Text>
    </>
  )
}
