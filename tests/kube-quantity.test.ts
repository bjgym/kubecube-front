import { describe, expect, it } from 'vitest'
import { parseQuantity, quantityForForm, quantityFromForm } from '@/domain/kube-quantity'

describe('quantity parsing', () => {
  it('reads the millicore suffix as a fraction of a core', () => {
    expect(quantityForForm('500m', 'cpu')).toBeCloseTo(0.5, 5)
    expect(quantityForForm('1500m', 'cpu')).toBeCloseTo(1.5, 5)
  })

  it('reads a binary memory suffix in Gi', () => {
    expect(quantityForForm('1Gi', 'memory')).toBeCloseTo(1, 5)
    expect(quantityForForm('512Mi', 'memory')).toBeCloseTo(0.5, 5)
    expect(quantityForForm('1024Mi', 'memory')).toBeCloseTo(1, 5)
  })

  it('reads a decimal suffix and a plain count', () => {
    expect(quantityForForm('20k', 'count')).toBe(20_000)
    expect(quantityForForm('4', 'count')).toBe(4)
    expect(quantityForForm('4', 'cpu')).toBe(4)
  })

  it('returns null for a value it cannot read instead of zero', () => {
    expect(quantityForForm('garbage', 'cpu')).toBeNull()
    expect(quantityForForm('', 'cpu')).toBeNull()
    expect(quantityForForm(undefined, 'memory')).toBeNull()
    expect(parseQuantity('1Xi')).toBeNull()
  })
})

describe('quantity writing', () => {
  it('keeps each field in its own unit', () => {
    expect(quantityFromForm(0.5, 'cpu')).toBe('0.5')
    expect(quantityFromForm(8, 'memory')).toBe('8Gi')
    expect(quantityFromForm(2, 'count')).toBe('2')
  })

  it('refuses to write a negative or an empty limit', () => {
    expect(quantityFromForm(-3, 'cpu')).toBeNull()
    expect(quantityFromForm(-3, 'memory')).toBeNull()
    // An empty field means "leave this limit alone", not "set it to zero".
    expect(quantityFromForm(undefined, 'cpu')).toBeNull()
    expect(quantityFromForm('', 'memory')).toBeNull()
    // An explicit zero is a real limit the operator chose.
    expect(quantityFromForm(0, 'cpu')).toBe('0')
  })

  it('round-trips the values the form shows', () => {
    expect(quantityForForm(quantityFromForm(1.5, 'cpu'), 'cpu')).toBeCloseTo(1.5, 5)
    expect(quantityForForm(quantityFromForm(16, 'memory'), 'memory')).toBeCloseTo(16, 5)
  })

  it('keeps the millicore reading a quota actually stores', () => {
    // The old parser turned `500m` into 500 cores and `1Gi` into 1 Gi-by-number.
    expect(quantityForForm('500m', 'cpu')).toBeCloseTo(0.5, 5)
    expect(quantityFromForm(quantityForForm('500m', 'cpu'), 'cpu')).toBe('0.5')
  })
})
