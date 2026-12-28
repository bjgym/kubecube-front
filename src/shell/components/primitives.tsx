import { msg, useMessage } from '@/shell/i18n/messages'
import { Button, Divider, Input, Skeleton, Space, Typography } from 'antd'
import { Plus, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn.ts'

/**
 * The console's block primitives.
 *
 * Every page in the console is built from four kinds of block: a panel that
 * groups content, a toolbar that filters a list, a section that sits inside a
 * panel, and a labelled field. Before these existed the same markup was written
 * out in a dozen plugins as a class-name string — `console-panel
 * console-panel-body`, `agentenv-section`, `rounded border
 * border-[var(--color-line-soft)] p-3` — so a change to the panel's border,
 * padding or radius reached whichever plugins happened to use that name and
 * missed the rest.
 *
 * Composing these instead means one edit here changes every surface that opts
 * in, and the primitives take their colour, radius and spacing from tokens
 * only. Callers may still pass `className` for spacing; they should not pass
 * colour, radius or type.
 */

export function Panel({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn('overflow-hidden rounded-lg border border-line-soft bg-surface shadow-card', className)} {...rest}>
      {children}
    </section>
  )
}

/**
 * A panel's padding region. The panel itself stays unpadded so a table or a
 * toolbar can reach its edges; content blocks wrap themselves in this.
 */
export function PanelBody({
  className,
  children,
  ...rest
}: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('px-4 py-3.5', className)} {...rest}>
      {children}
    </div>
  )
}

/**
 * A KPI row in one frame. The 1px grid gaps are the separators, so four
 * numbers read as one summary instead of four unrelated floating cards. The
 * columns auto-fit: a two-metric component dashboard and a four-metric tenant
 * overview use the same primitive without a page-specific grid.
 */
export function MetricGroup({
  className,
  children,
  ...rest
}: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <Panel className={className} {...rest}>
      <div className="grid gap-px bg-line-soft [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">{children}</div>
    </Panel>
  )
}

/** One label, value, optional unit and supporting line inside `MetricGroup`. */
export function Metric({
  label,
  value,
  suffix,
  caption,
  icon,
  loading = false,
  className,
  ...rest
}: {
  label: ReactNode
  value: ReactNode
  suffix?: ReactNode
  caption?: ReactNode
  icon?: ReactNode
  loading?: boolean
  className?: string
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('min-w-0 bg-surface p-4', className)} {...rest}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 text-xs font-medium text-ink-weak">{label}</span>
        {icon ? (
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-lane text-ink-weak" aria-hidden>
            {icon}
          </span>
        ) : null}
      </div>
      {loading ? (
        <Skeleton active paragraph={false} title={{ width: '64%' }} />
      ) : (
        <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="min-w-0 break-words text-xl font-semibold tabular-nums text-ink">{value}</span>
          {suffix ? <span className="text-xs text-ink-sub">{suffix}</span> : null}
        </div>
      )}
      {caption ? <div className="mt-1 text-xs text-ink-sub">{caption}</div> : null}
    </div>
  )
}

/**
 * A smaller bordered block inside a panel: one entry of a repeating editor
 * list, a preview card, a nested form section. The panel is the page's frame;
 * a card is the frame of one thing inside it.
 */
export function Card({
  className,
  tone = 'plain',
  children,
  ...rest
}: {
  className?: string
  /** `sunken` fills with the lane colour, for read-only preview content. */
  tone?: 'plain' | 'sunken'
  children: ReactNode
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('rounded-md border border-line-soft p-3', tone === 'sunken' ? 'bg-lane' : 'bg-surface', className)} {...rest}>
      {children}
    </div>
  )
}

/**
 * A panel header that filters or summarises the list below it. Left and right
 * groups wrap independently so a narrow viewport stacks them instead of
 * overlapping.
 */
export function PanelToolbar({
  className,
  start,
  end,
  ...rest
}: { className?: string; start?: ReactNode; end?: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3', className)} {...rest}>
      {start ? <div className="flex min-w-0 flex-wrap items-center gap-2.5">{start}</div> : null}
      {end ? <div className="flex min-w-0 flex-wrap items-center gap-2.5">{end}</div> : null}
    </div>
  )
}

/**
 * The console's section heading, for a title that belongs to a toolbar or a
 * panel header rather than to `Section`. One definition, so a page's h3 is the
 * same size and weight whether it comes from `Section` or from a toolbar.
 */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('m-0 text-base font-semibold text-ink', className)}>{children}</h3>
}

/**
 * A sub-group heading inside a form: a bold caption with a rule under it.
 *
 * Three workloads panels each defined their own copy, differing only in whether
 * the caption spans both columns of the field grid it sits in. `span` covers
 * that: a caption that is a direct child of `FieldGrid` spans both columns;
 * one inside a `Card` or a stacked div uses the default.
 */
export function GroupTitle({ children, span = true, className }: { children: ReactNode; span?: boolean; className?: string }) {
  return (
    <div className={cn('mt-4 mb-2', span && 'col-span-full', className)}>
      <Typography.Text strong>{children}</Typography.Text>
      <Divider className="!my-1" size="small" />
    </div>
  )
}

/**
 * A sub-view's header: a title, an optional supporting line and a right-aligned
 * action group, on one wrapping row. Used by a plugin's nested views (the
 * agentenv console's tabs, a detail panel inside a page) rather than the
 * page-level `PageHeader`.
 *
 * The four agentenv views each wrote this shape by hand with a
 * `Typography.Title level={4}` and `!mb-1`, so every copy decided its own
 * margin and title level. One primitive gives the nested views one hierarchy.
 */
export function ViewHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <div className="min-w-0">
        <Typography.Title level={4} className="!mb-1">
          {title}
        </Typography.Title>
        {description ? <Typography.Text type="secondary">{description}</Typography.Text> : null}
      </div>
      {actions ? <Space className="ml-auto">{actions}</Space> : null}
    </div>
  )
}

/**
 * A named block inside a page or a panel. The title sits at the console's
 * section weight so a page reads as the same hierarchy in every plugin.
 */
export function Section({
  title,
  extra,
  description,
  children,
  className,
  ...rest
}: {
  title?: ReactNode
  extra?: ReactNode
  description?: ReactNode
  children: ReactNode
  className?: string
  /**
   * `Section.title` is the ReactNode the heading renders; HTMLAttributes'
   * string `title` (the hover tooltip) is not exposed, so a caller cannot
   * accidentally set two different "titles".
   */
} & Omit<React.HTMLAttributes<HTMLElement>, 'title'>) {
  return (
    <section className={cn('min-w-0', className)} {...rest}>
      {title || extra ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title ? <SectionTitle>{title}</SectionTitle> : <span />}
          {extra}
        </div>
      ) : null}
      {description ? <p className="mb-3 mt-0 text-xs text-ink-weak">{description}</p> : null}
      {children}
    </section>
  )
}

/**
 * A labelled form field. `full` spans both grid columns.
 */
export function Field({
  label,
  hint,
  full = false,
  children,
  className,
  ...rest
}: {
  label: ReactNode
  hint?: ReactNode
  full?: boolean
  children: ReactNode
  className?: string
} & React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label className={cn('grid min-w-0 gap-1.5 text-xs text-ink-weak', full && 'col-span-full', className)} {...rest}>
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-2xs text-ink-sub">{hint}</span> : null}
    </label>
  )
}

/**
 * Two-column field grid, collapsing to one column when the viewport cannot
 * hold two usable halves.
 */
export function FieldGrid({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('grid gap-x-4 gap-y-3 md:grid-cols-2', className)} {...rest}>
      {children}
    </div>
  )
}

/**
 * A repeating row of equal controls with a trailing remove button. Used for
 * labels, annotations, environment variables, ports, routes and TLS entries.
 */
export function RowGrid({
  children,
  className,
  style,
  ...rest
}: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('console-row-grid grid items-center gap-2', className)}
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr)) 32px', ...style }}
      {...rest}
    >
      {children}
    </div>
  )
}

/**
 * A repeating key/value list: labels, annotations, selectors, Secret data,
 * environment variables. Two editors (the workloads resource form and the
 * netmgmt policy form) differed only in input size and button wording, so the
 * shell owns the row, the remove control and the add action.
 */
export function KeyValueEditor({
  entries,
  onChange,
  disabled = false,
  keyPlaceholder = msg('键'),
  valuePlaceholder = msg('值'),
  addLabel = msg('添加'),
  size = 'middle',
}: {
  entries: Array<{ key: string; value: string }>
  onChange: (entries: Array<{ key: string; value: string }>) => void
  disabled?: boolean
  keyPlaceholder?: string
  valuePlaceholder?: string
  addLabel?: string
  size?: 'small' | 'middle'
}) {
  const msg = useMessage()

  return (
    <div className="grid gap-2">
      {entries.map((entry, index) => (
        <RowGrid key={index}>
          <Input
            size={size}
            value={entry.key}
            placeholder={keyPlaceholder}
            disabled={disabled}
            onChange={(event) =>
              onChange(entries.map((item, current) => (current === index ? { ...item, key: event.target.value } : item)))
            }
          />
          <Input
            size={size}
            value={entry.value}
            placeholder={valuePlaceholder}
            disabled={disabled}
            onChange={(event) =>
              onChange(entries.map((item, current) => (current === index ? { ...item, value: event.target.value } : item)))
            }
          />
          <Button
            size={size}
            type="text"
            danger
            icon={<X size={14} />}
            disabled={disabled}
            aria-label={msg('移除{{0}}', addLabel)}
            onClick={() => onChange(entries.filter((_item, current) => current !== index))}
          />
        </RowGrid>
      ))}
      <Space>
        <Button size={size} icon={<Plus size={14} />} disabled={disabled} onClick={() => onChange([...entries, { key: '', value: '' }])}>
          {addLabel}
        </Button>
      </Space>
    </div>
  )
}

/**
 * A preformatted block: commands, JSON, rendered manifests, Dockerfiles.
 *
 * These were written out as the same eleven-utility string in five plugins —
 * sometimes with the padding and wrap mode spelled differently — so a change to
 * the console's code block reached whichever copy was edited and none of the
 * others. `wrap` is the one real variation: a JSON dump wraps anywhere to keep
 * a long key visible, a command wraps at word boundaries so it stays readable.
 */
export function CodeBlock({
  className,
  wrap = 'word',
  maxHeight = '18rem',
  plain = false,
  children,
  style,
  ...rest
}: {
  className?: string
  wrap?: 'word' | 'anywhere'
  maxHeight?: string
  /**
   * A block already inside a bordered container keeps the container's frame and
   * spacing; `plain` drops the primitive's own border, fill and padding so the
   * result is one box, not two nested ones.
   */
  plain?: boolean
  children: ReactNode
} & React.HTMLAttributes<HTMLPreElement>) {
  return (
    <pre
      className={cn(
        'm-0 overflow-auto font-mono text-xs whitespace-pre-wrap text-ink',
        !plain && 'rounded-md border border-line-soft bg-lane p-3',
        wrap === 'anywhere' ? 'break-all' : 'break-words',
        className,
      )}
      style={maxHeight === 'none' ? style : { maxHeight, ...style }}
      {...rest}
    >
      {children}
    </pre>
  )
}
