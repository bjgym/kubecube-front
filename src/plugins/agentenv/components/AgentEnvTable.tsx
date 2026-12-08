import { Table, type TableProps } from 'antd'

function ellipsisColumns<RecordType>(columns: TableProps<RecordType>['columns']): TableProps<RecordType>['columns'] {
  return columns?.map((column) => {
    if ('children' in column) return { ...column, children: ellipsisColumns(column.children) ?? [] }
    if (column.key === 'actions' || column.title === '操作' || column.ellipsis === false) return column

    const getCellProps = column.onCell
    return {
      ...column,
      ellipsis: { showTitle: true },
      onCell: (record, index) => {
        const cellProps = getCellProps?.(record, index)
        return {
          ...cellProps,
          onMouseEnter: (event) => {
            cellProps?.onMouseEnter?.(event)
            const fullText = event.currentTarget.innerText.replace(/\s+/g, ' ').trim()
            if (fullText) event.currentTarget.title = fullText
          },
        }
      },
    }
  })
}

export function AgentEnvTable<RecordType>({ className, columns, tableLayout = 'fixed', ...props }: TableProps<RecordType>) {
  return (
    <Table<RecordType>
      {...props}
      className={['agentenv-table', className].filter(Boolean).join(' ')}
      columns={ellipsisColumns(columns)}
      tableLayout={tableLayout}
    />
  )
}
