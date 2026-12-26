import { describe, expect, it } from 'vitest'
import { alertNamespaceHint } from '@/domain/alert-namespace'
import {
  blankGroup,
  changedRuleGroups,
  manualRuleExpression,
  prometheusRuleSpec,
  ruleGroupsFromResource,
  rulePairs,
} from '@/domain/prometheus-rule'
import { channelProblem, channelSummary, newAlertReceiver, receiverProblem } from '@/domain/alertmanager'
describe('alert rule drafts', () => {
  it('describes a fallback without promising project-wide access', () => {
    expect(alertNamespaceHint('shop', false, true)).toContain('当前仅读写所选空间 shop')
    expect(alertNamespaceHint('shop', false, true)).not.toContain('所有空间共享')
  })
  it('separates manual, generated, and recording expressions', () => {
    const group = blankGroup()
    const rule = group.rules[0]!
    rule.normal.conditions = [{ record: 'up', operator: '<', value: '1' }]
    rule.name = 'Down'
    expect(manualRuleExpression(rule)).toBe('(up) < 1')
    rule.manualEdited = true
    rule.expr = 'up == 0'
    expect(manualRuleExpression(rule)).toBe('up == 0')
    expect(prometheusRuleSpec([group]).groups[0]!.rules).toMatchObject([{ alert: 'Down', expr: '(up) < 1' }])
    rule.kind = 'record'
    expect(prometheusRuleSpec([group]).groups[0]!.rules).toEqual([{ record: 'Down', expr: 'up == 0' }])
  })
  it('preserves a recording rule with an existing severity label and annotation', () => {
    const groups = [
      { name: 'ops', rules: [{ record: 'a', expr: 'sum(up)', labels: { severity: 'critical' }, annotations: { summary: 'old' } }] },
    ]
    expect(prometheusRuleSpec(ruleGroupsFromResource({ spec: { groups } }))).toEqual({ groups })
  })
  it('rejects hidden collisions and leaves output values including equals untouched', () => {
    expect(rulePairs(' a =one=two\n\nb=three', [], [], 'labels')).toEqual({ a: 'one=two', b: 'three' })
    expect(() => rulePairs('a=one\na=two', [], [], 'labels')).toThrow('第 2 行 重复键 a')
    expect(() => rulePairs('severity=critical', [], ['severity'], 'labels')).toThrow('专用字段')
    expect(() => rulePairs('dangling', [], [], 'labels')).toThrow('key=value')
  })
  it('identifies precisely the groups affected by reloading', () => {
    const group = blankGroup()
    expect(changedRuleGroups([group], [group])).toEqual([])
    expect(changedRuleGroups([group], [{ ...group, name: 'next' }])[0]).toContain('availability → next')
    expect(changedRuleGroups([group], [])[0]).toContain('移除')
  })
})
describe('notification checks', () => {
  it('rejects malformed recipients, credentials and SMTP endpoints', () => {
    const email = { ...newAlertReceiver('email'), to: 'ops@example.com' }
    expect(channelProblem(email)).toBeNull()
    expect(channelProblem({ ...email, to: 'no-at' })).toContain('邮箱')
    expect(channelProblem({ ...email, smarthost: 'smtp.example.com:99999' })).toContain('端口')
    expect(channelProblem({ ...email, authSecret: { name: 'smtp' } })).toContain('一起填写')
    expect(channelProblem({ ...email, authPassword: { name: 'smtp', key: 'auth' } })).toContain('用户名')
  })
  it('distinguishes the exact channel with an invalid destination', () => {
    const webhook = { ...newAlertReceiver('webhook'), url: 'https://example.invalid/test' }
    expect(receiverProblem([webhook, { ...webhook, url: 'ftp://example.invalid' }])).toContain('渠道 2')
    expect(receiverProblem([{ ...webhook, url: ' ' }])).toContain('缺少目标')
    expect(channelSummary([webhook, { ...webhook, sendResolved: false }])).toBe('Webhook（含恢复）、Webhook（仅告警）')
  })
  it('checks enterprise app identifiers and each destination', () => {
    const channel = { ...newAlertReceiver('wechat'), toUser: 'ops', corpID: 'id', agentID: '12', apiSecret: { name: 'wechat', key: 'api' } }
    expect(channelProblem(channel)).toBeNull()
    expect(channelProblem({ ...channel, toUser: 'ops|' })).toContain('空项')
    expect(channelProblem({ ...channel, agentID: 'not-id' })).toContain('AgentID')
    expect(channelProblem({ ...channel, toParty: 'abc' })).toContain('部门')
  })
})
