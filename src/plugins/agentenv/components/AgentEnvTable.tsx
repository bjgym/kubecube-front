import { msg, useMessage } from '@/shell/i18n/messages'
import { Table, Modal, Typography, type TableProps } from 'antd'
import { MoveHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useCompactLayout } from '@/shell/use-media-query'

function ellipsisColumns<RecordType>(
  columns: TableProps<RecordType>['columns'],
  open: (value: string) => void,
): TableProps<RecordType>['columns'] {
  return columns?.map((column) => {
    if ('children' in column) return { ...column, children: ellipsisColumns(column.children, open) ?? [] }
    if (column.key === 'actions' || column.title === msg('操作') || column.ellipsis === false) return column

    const getCellProps = column.onCell
    return {
      ...column,
      ellipsis: { showTitle: true },
      onCell: (record, index) => {
        const cellProps = getCellProps?.(record, index)
        return {
          ...cellProps,
          tabIndex: cellProps?.tabIndex ?? 0,
          title: cellProps?.title ?? msg('按 Enter 或点击查看并复制完整内容'),
          onKeyDown: (event) => {
            cellProps?.onKeyDown?.(event)
            if (!event.defaultPrevented && event.key === 'Enter' && event.target === event.currentTarget)
              open(event.currentTarget.innerText)
          },
          onClick: (event) => {
            cellProps?.onClick?.(event)
            if (
              !event.defaultPrevented &&
              !(event.target as HTMLElement).closest('a,button,input,label,[role="button"],[role="combobox"],[role="switch"]') &&
              !window.getSelection()?.toString()
            )
              open(event.currentTarget.innerText)
          },
          onMouseEnter: (event) => {
            cellProps?.onMouseEnter?.(event)
            const fullText = (event.currentTarget.innerText || event.currentTarget.textContent || '').replace(/\s+/g, ' ').trim()
            if (fullText && !cellProps?.title) event.currentTarget.title = fullText
          },
        }
      },
    }
  })
}

export function AgentEnvTable<RecordType>({ className, columns, tableLayout = 'fixed', ...props }: TableProps<RecordType>) {
  const msg = useMessage()

  const [detail, setDetail] = useState('')
  const compact = useCompactLayout(720)
  const scrollWidth = props.scroll?.x
  const widerThanPanel = useCompactLayout(typeof scrollWidth === 'number' ? scrollWidth : 0)
  // On narrow panels sticky columns at opposite ends can cover the entire scroll area.
  const visibleColumns = compact ? columns?.map((column) => ({ ...column, fixed: undefined })) : columns
  return (
    <>
      {compact && widerThanPanel && Boolean(props.dataSource?.length) && (
        <div className="flex items-center gap-1 px-2 py-1 text-xs text-ink-weak">
          <MoveHorizontal size={14} aria-hidden />
          {msg('左右滑动查看更多列')}
        </div>
      )}
      <Table<RecordType>
        {...props}
        className={['agentenv-table', className].filter(Boolean).join(' ')}
        columns={ellipsisColumns(visibleColumns, setDetail)}
        pagination={
          compact && props.pagination !== false ? { ...props.pagination, simple: true, showSizeChanger: false } : props.pagination
        }
        tableLayout={tableLayout}
      />
      <Modal open={Boolean(detail)} title={msg('单元格完整内容')} footer={null} onCancel={() => setDetail('')}>
        <Typography.Paragraph className="whitespace-pre-wrap [overflow-wrap:anywhere]" copyable>
          {detail}
        </Typography.Paragraph>
      </Modal>
    </>
  )
}
