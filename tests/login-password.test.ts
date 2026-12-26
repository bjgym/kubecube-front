import { expect, it } from 'vitest'
import { strongPassword, passwordRule } from '@/domain/login-password'
it('matches the hint for mixed case and whitespace', () => {
  expect(strongPassword('Upperlower')).toBeNull()
  for (const bad of ['lowercase', 'Abc 1234', 'Ab中文1234', 'A1']) expect(strongPassword(bad)).toContain(passwordRule)
})
