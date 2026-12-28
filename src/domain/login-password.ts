import { msg } from '@/shell/i18n/messages'
export const passwordRule = '8–20 位，不能包含空格或中文字符，至少含大写字母、小写字母、数字、特殊字符中的两类'
export function strongPassword(value: string): string | null {
  const categories = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length
  if (value.length < 8 || value.length > 20 || /[\s\u4E00-\u9FA5]/.test(value) || categories < 2)
    return msg('密码要求 ·') + ' ' + msg(passwordRule)
  return null
}
