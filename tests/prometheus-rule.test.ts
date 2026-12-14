import { describe, expect, it } from 'vitest'
import { blankRule, prometheusRuleSpec, resetRuleIds, ruleGroupsFromResource, type EditableGroup } from '@/domain/prometheus-rule'

function resource(spec: unknown) {
  return { spec }
}

describe('prometheus rule editor model', () => {
  it('reads the group interval back instead of an empty string', () => {
    resetRuleIds()
    const groups = ruleGroupsFromResource(
      resource({
        groups: [
          {
            name: 'availability',
            interval: '30s',
            rules: [{ alert: 'Down', expr: '(up) < 1', for: '5m', labels: { severity: 'critical' } }],
          },
        ],
      }),
    )
    expect(groups.map((group) => group.interval)).toEqual(['30s'])
  })

  it('keeps the labels and annotations the form does not own', () => {
    resetRuleIds()
    const groups = ruleGroupsFromResource(
      resource({
        groups: [
          {
            name: 'rules',
            rules: [
              {
                alert: 'HighCPU',
                expr: '(x) > 1',
                labels: { severity: 'warning', team: 'platform' },
                annotations: {
                  summary: 'CPU 过高',
                  description: '持续 5 分钟',
                  runbook_url: 'https://runbook.example.com/cpu',
                  extendInfo: JSON.stringify({ perspect: 'metric' }),
                  owner: 'platform',
                },
              },
            ],
          },
        ],
      }),
    )
    const rule = groups[0]!.rules[0]!
    expect(rule.summary).toBe('CPU 过高')
    expect(rule.description).toBe('持续 5 分钟')
    expect(rule.runbookUrl).toBe('https://runbook.example.com/cpu')
    expect(rule.labels).toEqual([{ key: 'team', value: 'platform' }])
    expect(rule.annotations).toEqual([{ key: 'owner', value: 'platform' }])
  })

  it('open-then-save keeps the interval, the extra labels and the annotations', () => {
    resetRuleIds()
    const spec = {
      groups: [
        {
          name: 'availability',
          interval: '1m',
          rules: [
            {
              alert: 'HighCPU',
              expr: '(cpu) > 0.8',
              for: '5m',
              labels: { severity: 'critical', team: 'platform' },
              annotations: {
                summary: 'CPU 过高',
                description: '持续 5 分钟',
                runbook_url: 'https://runbook.example.com/cpu',
                owner: 'platform',
              },
            },
          ],
        },
      ],
    }
    const groups = ruleGroupsFromResource(resource(spec))
    expect(prometheusRuleSpec(groups)).toEqual(spec)
  })

  it('serializes the normal-mode dimensions, targets, operation and conditions', () => {
    resetRuleIds()
    const spec = {
      groups: [
        {
          name: 'workload',
          rules: [
            {
              alert: 'ReplicasLow',
              expr: '(kube_deployment_status_replicas_available) < 1',
              labels: { severity: 'warning' },
              annotations: {
                extendInfo: JSON.stringify({
                  perspect: 'metric',
                  dimension: 'workload',
                  scope: 'statefulset',
                  targets: ['shop-web'],
                  operation: 'and',
                  conditions: [{ record: 'kube_deployment_status_replicas_available', operator: '<', value: '1' }],
                }),
              },
            },
          ],
        },
      ],
    }
    const groups: EditableGroup[] = ruleGroupsFromResource(resource(spec))
    const saved = prometheusRuleSpec(groups)
    const rule = (saved.groups[0]!.rules as Array<Record<string, any>>)[0]!
    const parsed = JSON.parse(rule.annotations.extendInfo)
    expect(parsed).toMatchObject({ dimension: 'workload', scope: 'statefulset', operation: 'and', targets: ['shop-web'] })
    // A single condition joins onto nothing, so the operator only shows from the
    // second condition on; `operation` still round-trips through extendInfo.
    expect(rule.expr).toBe('(kube_deployment_status_replicas_available{target=~"shop-web"}) < 1')
  })

  it('drops an interval the user cleared and refuses an unnamed group or rule', () => {
    resetRuleIds()
    const groups: EditableGroup[] = [
      { id: 1, name: 'g', interval: '', rules: [{ ...blankRule(), mode: 'promql', name: 'Up', expr: '(up) < 1' }] },
    ]
    expect(prometheusRuleSpec(groups).groups[0]).not.toHaveProperty('interval')

    const noName: EditableGroup = { id: 1, name: ' ', interval: '', rules: [blankRule()] }
    expect(() => prometheusRuleSpec([noName])).toThrow('规则组名称不能为空')

    const rule = { ...blankRule(), name: '', expr: 'up' }
    expect(() => prometheusRuleSpec([{ id: 1, name: 'g', interval: '', rules: [rule] }])).toThrow('缺少名称或表达式')
  })

  it('keeps a record rule free of the alert-only fields', () => {
    resetRuleIds()
    const groups: EditableGroup[] = [
      {
        id: 1,
        name: 'derived',
        interval: '',
        rules: [
          {
            ...blankRule(),
            kind: 'record',
            name: 'job:http_requests:rate5m',
            expr: 'rate(http_requests_total[5m])',
            labels: [{ key: 'team', value: 'platform' }],
          },
        ],
      },
    ]
    const rule = (prometheusRuleSpec(groups).groups[0]!.rules as Array<Record<string, any>>)[0]!
    expect(rule).toEqual({
      record: 'job:http_requests:rate5m',
      expr: 'rate(http_requests_total[5m])',
      labels: { team: 'platform' },
    })
  })
})
