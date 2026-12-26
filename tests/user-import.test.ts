import { it, expect } from 'vitest'
import { validImportHeader, importReport } from '@/domain/user-import'
it('requires the original column order even with BOM and quoted headers', () => {
  expect(validImportHeader('\ufeff"name",password,displayName,email,phone')).toBe(true)
  expect(validImportHeader('password,name,displayName,email,phone')).toBe(false)
  expect(validImportHeader('name,password,displayName,email')).toBe(false)
})
it('exports only physical row numbers and failure reasons', () => {
  expect(importReport(['row 5: duplicate', 'legacy: invalid'])).toBe('第 5 行 · duplicate\n第 未知 行 · invalid')
})
