import { useMessage } from '@/shell/i18n/messages'
import { Button, Input, Spin, Table, type TableProps } from 'antd'
import { useCompactLayout } from '@/shell/use-media-query'

type ApprovalTableProps<Row> = Pick<TableProps<Row>, 'rowKey' | 'dataSource' | 'columns' | 'scroll'> & {
  keyword: string
  onKeywordChange: (keyword: string) => void
  mine: boolean
  onMineChange: (mine: boolean) => void
  loading: boolean
  emptyText: string
}

export function ApprovalTable<Row>({
  keyword,
  onKeywordChange,
  mine,
  onMineChange,
  loading,
  emptyText,
  ...table
}: ApprovalTableProps<Row>) {
  const msg = useMessage()

  const narrow = useCompactLayout(340)
  return (
    <>
      <div className="flex min-w-0 items-center gap-2 px-4 py-3">
        <Input
          allowClear
          aria-label={msg('按编号、空间或 UID 查找')}
          placeholder={narrow ? msg('搜索申请') : msg('按编号、空间或 UID 查找')}
          className="min-w-0 max-w-72"
          value={keyword}
          onChange={(e) => onKeywordChange(e.target.value)}
        />
        <Button className="shrink-0" aria-pressed={mine} type={mine ? 'primary' : 'default'} onClick={() => onMineChange(!mine)}>
          {msg('待我处理')}
        </Button>
      </div>
      {table.dataSource?.length ? (
        <Table<Row> {...table} loading={loading} pagination={false} size="small" />
      ) : (
        <div role="status" className="border-t border-line-soft px-4 py-6 text-center text-sm text-ink-weak">
          {loading ? <Spin size="small" /> : emptyText}
        </div>
      )}
    </>
  )
}
