import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CodeBlock, Field, FieldGrid, Metric, MetricGroup, Panel, PanelBody, PanelToolbar, RowGrid, Section } from './primitives.tsx'

afterEach(cleanup)

/**
 * Every primitive must pass layout attributes through to its own element.
 *
 * The failure this pins is concrete: a plugin migration replaced a styled
 * `<pre data-testid="baseline-project-dockerfile-preview">` with `CodeBlock` and
 * the id was swallowed, so a passing unit test failed with "unable to find an
 * element". A primitive that drops `data-*` breaks every test and every anchor
 * that relied on the element it replaced, and it does so silently.
 */
describe('primitives forward DOM attributes', () => {
  it('keeps a test id on each primitive that owns an element', () => {
    render(
      <div>
        <Panel data-testid="p">
          <PanelBody data-testid="pb">
            <PanelToolbar data-testid="pt" start={<span>s</span>} />
            <Section data-testid="s" title="t">
              x
            </Section>
            <Field label="l" data-testid="f">
              y
            </Field>
            <FieldGrid data-testid="fg">z</FieldGrid>
            <RowGrid data-testid="rg">w</RowGrid>
            <CodeBlock data-testid="cb">v</CodeBlock>
          </PanelBody>
        </Panel>
      </div>,
    )
    for (const id of ['p', 'pb', 'pt', 's', 'f', 'fg', 'rg', 'cb']) {
      expect(screen.getByTestId(id)).toBeTruthy()
    }
  })

  it('keeps aria attributes a caller set for accessibility', () => {
    render(<Panel aria-label="资源概览">x</Panel>)
    expect(screen.getByLabelText('资源概览')).toBeTruthy()
  })

  it('applies a caller className without replacing its own layout', () => {
    render(<CodeBlock className="mb-2">x</CodeBlock>)
    const block = screen.getByText('x')
    // Both the primitive's own surface and the caller's spacing survive: a
    // caller positions, the primitive decides how a code block looks.
    expect(block.className).toContain('mb-2')
    expect(block.className).toContain('border-line-soft')
  })

  it('keeps the caller style alongside its own max height', () => {
    render(<CodeBlock style={{ color: 'var(--color-text)' }}>y</CodeBlock>)
    const block = screen.getByText('y')
    expect(block.style.color).toBe('var(--color-text)')
    expect(block.style.maxHeight).toBe('18rem')
  })

  it('keeps the key/value row usable by applying its grid template inline', () => {
    render(<RowGrid data-testid="rg">w</RowGrid>)
    expect(screen.getByTestId('rg').className).toContain('console-row-grid')
    expect(screen.getByTestId('rg').style.gridTemplateColumns).toBe('repeat(auto-fit, minmax(140px, 1fr)) 32px')
  })

  it('composes metrics in one panel and forwards their DOM attributes', () => {
    render(
      <MetricGroup data-testid="metrics" aria-label="资源摘要">
        <Metric data-testid="metric" label="CPU 使用" value={42} suffix="%" caption="最近 1 小时" icon={<span>icon</span>} />
      </MetricGroup>,
    )
    const group = screen.getByLabelText('资源摘要')
    expect(group.className).toContain('shadow-card')
    expect(screen.getByTestId('metric')).toBeTruthy()
    expect(screen.getByText('CPU 使用')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('%')).toBeTruthy()
    expect(screen.getByText('最近 1 小时')).toBeTruthy()
  })

  it('keeps a metric label visible while its value loads', () => {
    render(<Metric label="可见空间" value={12} loading />)
    expect(screen.getByText('可见空间')).toBeTruthy()
    expect(screen.queryByText('12')).toBeNull()
  })
})
