import { Context } from '@deepseek-ai/cordis'
import { getI18n, setI18n } from 'react-i18next'
import { expect, it } from 'vitest'
import { I18nService, LOCALE_STORAGE_KEY } from '@/shell/i18n/i18n-service'
import messages from '@/shell/i18n/locales/messages.en.json'
import { msg } from '@/shell/i18n/messages'
import { statusLabel } from '@/domain/status-label'
import { OPERATION_LABELS } from '@/domain/agent-permission-draft'
import { emptyLogConfigForm, logConfigIssue } from '@/domain/logconfig-form'
import { documentTitleFor } from '@/utils/document-title'

it('keeps English messages complete and preserves every interpolation slot', () => {
  const slots = (text: string) =>
    text
      .match(/\{\{\d+\}\}/g)
      ?.sort()
      .join() || ''
  const invalid = Object.entries(messages).filter(
    ([key, value]) => !value.trim() || /\p{Script=Han}/u.test(value) || slots(key) !== slots(value),
  )
  expect(invalid).toEqual([])
})

it('updates registered labels and validation in both directions without translating data', async () => {
  const previous = getI18n()
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY)
  const lang = document.documentElement.lang
  const ctx = new Context()
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-Hans')
    await ctx.plugin(class extends I18nService {})
    const form = { ...emptyLogConfigForm(), ignoreOlder: 'invalid' }
    expect(OPERATION_LABELS.get).toBe('查看对象（含 YAML）')
    expect(logConfigIssue(form)?.target).toBe('log-duration')
    ctx.i18n.setLocale('en')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(documentTitleFor('空间总览', '/namespace')).toMatch(/^Workspace overview · /)
    expect(OPERATION_LABELS.get).not.toMatch(/\p{Script=Han}/u)
    expect(statusLabel('Running')).toBe('Running')
    expect(statusLabel('启动中（自定义）')).toBe('启动中（自定义）')
    expect(msg('选择 {{0}}', '状态 $& {{0}}')).toBe('Select 状态 $& {{0}}')
    expect(logConfigIssue(form)?.target).toBe('log-duration')
    expect(logConfigIssue(form)?.message).not.toMatch(/\p{Script=Han}/u)
    ctx.i18n.setLocale('zh-Hans')
    expect(documentTitleFor('空间总览', '/namespace')).toMatch(/^空间总览 · /)
    expect(statusLabel('Running')).toBe('运行中')
    expect(OPERATION_LABELS.get).toBe('查看对象（含 YAML）')
  } finally {
    setI18n(previous)
    document.documentElement.lang = lang
    if (saved === null) localStorage.removeItem(LOCALE_STORAGE_KEY)
    else localStorage.setItem(LOCALE_STORAGE_KEY, saved)
  }
})
