import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StatusBadge, statusTone, toneTagColor, toneTimelineColor, type Tone } from './feedback.tsx'

afterEach(cleanup)

const statusTagClasses = ['ant-tag-success', 'ant-tag-warning', 'ant-tag-error', 'ant-tag-processing']

function tagOf(text: string): HTMLElement {
  const tag = screen.getByText(text).closest('.ant-tag')
  if (!(tag instanceof HTMLElement)) throw new Error(`${text} did not render inside an ant-tag`)
  return tag
}

/**
 * The failure this pins: the tag palette kept Ant Design preset colour names
 * (`green`, `orange`, `red`, `blue`), so a status token edit never reached a
 * status tag. Every tone must name the Ant Design status whose surface and text
 * are bridged from the status roles.
 */
describe('the status tone palette', () => {
  it('maps every tone to the Ant Design status whose palette reads the tokens', () => {
    const expected: Record<Tone, string | undefined> = {
      success: 'success',
      warning: 'warning',
      danger: 'error',
      info: 'processing',
      neutral: undefined,
    }
    for (const [tone, color] of Object.entries(expected)) {
      expect(toneTagColor(tone as Tone), tone).toBe(color)
    }
  })

  it('never returns an Ant Design preset colour name', () => {
    const presets = new Set([
      'blue',
      'purple',
      'cyan',
      'green',
      'magenta',
      'pink',
      'red',
      'orange',
      'yellow',
      'volcano',
      'geekblue',
      'gold',
      'lime',
    ])
    for (const tone of ['success', 'warning', 'danger', 'info'] as const) {
      expect(presets.has(toneTagColor(tone) ?? '')).toBe(false)
    }
  })

  it('prints the status variant StatusBadge selects', () => {
    const tones: [Tone, string | null][] = [
      ['success', 'ant-tag-success'],
      ['warning', 'ant-tag-warning'],
      ['danger', 'ant-tag-error'],
      ['info', 'ant-tag-processing'],
    ]
    for (const [tone, statusClass] of tones) {
      render(<StatusBadge tone={tone}>{tone}</StatusBadge>)
      const tag = tagOf(tone)
      expect(tag.classList.contains('ant-tag-filled'), tone).toBe(true)
      if (statusClass) expect(tag.classList.contains(statusClass), tone).toBe(true)
      cleanup()
    }
  })

  it('leaves a neutral badge on the default tag, with no status variant', () => {
    render(<StatusBadge tone="neutral">未知</StatusBadge>)
    const tag = tagOf('未知')
    for (const statusClass of statusTagClasses) expect(tag.classList.contains(statusClass)).toBe(false)
  })

  it('lets an explicit tone override the status text the API returned', () => {
    render(
      <StatusBadge status="enabled" tone="warning">
        待确认
      </StatusBadge>,
    )
    expect(tagOf('待确认').classList.contains('ant-tag-warning')).toBe(true)
    expect(statusTone('enabled')).toBe('success')
  })

  it('classifies asynchronous cluster states instead of painting them neutral', () => {
    expect(statusTone('processing')).toBe('info')
    expect(statusTone('deleting')).toBe('warning')
  })

  it('carries a shape as well as colour and text', () => {
    render(<StatusBadge status="processing">接入中</StatusBadge>)
    const tag = tagOf('接入中')
    expect(tag.classList.contains('ant-tag-processing')).toBe(true)
    expect(tag.querySelector('.bg-info')).toBeTruthy()
  })
})

/**
 * A Timeline dot receives its colour as a CSS custom-property value; a status
 * name like `success` is not a colour there and paints nothing. The tone must
 * therefore resolve to a token role reference.
 */
describe('the timeline dot palette', () => {
  it('maps every tone to a status role reference', () => {
    const expected: Record<Tone, string> = {
      success: 'var(--color-online)',
      warning: 'var(--color-warning)',
      danger: 'var(--color-danger)',
      info: 'var(--color-info)',
      neutral: 'var(--color-text-sub)',
    }
    for (const [tone, value] of Object.entries(expected)) {
      expect(toneTimelineColor(tone as Tone), tone).toBe(value)
    }
  })
})
