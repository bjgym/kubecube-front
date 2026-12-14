import { describe, expect, it } from 'vitest'
import { EVENT_REFRESH_INTERVALS, EVENT_TYPES, eventFieldSelector, eventInScope, eventRowKey, filterEventType } from '@/domain/event-scope'

const deploymentEvents = [
  { involvedObject: { name: 'shop-web', kind: 'Deployment' }, type: 'Normal' },
  { involvedObject: { name: 'shop-web-00-x', kind: 'Pod' }, type: 'Warning' },
  { involvedObject: { name: 'shop-web-00-y', kind: 'Pod' }, type: 'Normal' },
  { involvedObject: { name: 'other', kind: 'Pod' }, type: 'Normal' },
]

describe('event selector', () => {
  it('names the resource itself in the resource scope', () => {
    expect(eventFieldSelector({ scope: 'resource', name: 'shop-web', kind: 'Deployment' })).toBe(
      'involvedObject.name=shop-web,involvedObject.kind=Deployment',
    )
  })

  it('names one Pod, or every Pod, in the Pod scope', () => {
    expect(eventFieldSelector({ scope: 'pods', name: 'shop-web', kind: 'Deployment', pod: 'shop-web-00-x' })).toBe(
      'involvedObject.name=shop-web-00-x,involvedObject.kind=Pod',
    )
    expect(eventFieldSelector({ scope: 'pods', name: 'shop-web', kind: 'Deployment', pod: '  ' })).toBe('involvedObject.kind=Pod')
  })
})

describe('event scope filtering', () => {
  const related = ['shop-web-00-x', 'shop-web-00-y']

  it('keeps only the resource in the resource scope', () => {
    expect(
      deploymentEvents.filter((event) => eventInScope(event, { scope: 'resource', name: 'shop-web', kind: 'Deployment' }, related)),
    ).toHaveLength(1)
  })

  it('keeps the related Pods and drops a Pod belonging to another object', () => {
    const pods = deploymentEvents.filter((event) => eventInScope(event, { scope: 'pods', name: 'shop-web', kind: 'Deployment' }, related))
    expect(pods.map((event) => event.involvedObject.name)).toEqual(['shop-web-00-x', 'shop-web-00-y'])
  })

  it('narrows to one Pod when one is chosen', () => {
    const one = deploymentEvents.filter((event) =>
      eventInScope(event, { scope: 'pods', name: 'shop-web', kind: 'Deployment', pod: 'shop-web-00-y' }, related),
    )
    expect(one).toHaveLength(1)
  })
})

describe('event type filter', () => {
  it('keeps everything with no filter and one type otherwise', () => {
    expect(filterEventType(deploymentEvents, '')).toHaveLength(4)
    expect(filterEventType(deploymentEvents, 'Warning')).toHaveLength(1)
    expect(filterEventType(deploymentEvents, 'Normal')).toHaveLength(3)
  })

  it('reads a missing type as Normal, the Kubernetes default', () => {
    const untyped: Array<{ type?: string; involvedObject?: { name?: string; kind?: string } }> = [{ involvedObject: {} }]
    expect(filterEventType(untyped, 'Normal')).toHaveLength(1)
  })

  it('offers the three filter options and four refresh intervals', () => {
    expect(EVENT_TYPES.map((entry) => entry.value)).toEqual(['', 'Warning', 'Normal'])
    expect(EVENT_REFRESH_INTERVALS.map((entry) => entry.value)).toEqual([0, 10_000, 30_000, 60_000])
  })
})

describe('event row key', () => {
  it('prefers the stable UID over the generated name', () => {
    expect(eventRowKey({ metadata: { uid: 'uid-1', name: 'shop-web.17a' } })).toBe('uid-1')
    expect(eventRowKey({ metadata: { name: 'shop-web.17a' } })).toBe('shop-web.17a')
    expect(eventRowKey({})).toBe('')
  })
})
