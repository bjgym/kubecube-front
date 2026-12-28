import { msg } from '@/shell/i18n/messages'
import { parse, parseAllDocuments, stringify } from 'yaml'

export function toYAML(value: unknown): string {
  return stringify(value, { indent: 2, lineWidth: 0 })
}

export function fromYAML<T = unknown>(content: string): T {
  return parse(content) as T
}

export function validateYAML(content: string): string | null {
  if (!content.trim()) return msg('YAML 内容不能为空')
  try {
    const value = parse(content)
    if (!value || typeof value !== 'object') return msg('请输入有效的 Kubernetes 资源对象')
    return null
  } catch (error) {
    return error instanceof Error ? error.message : msg('YAML 格式不正确')
  }
}

export function parseYAMLAPIDocuments(content: string): unknown[] {
  if (!content.trim()) throw new Error(msg('YAML 内容不能为空'))
  const documents = parseAllDocuments(content)
  const issue = documents.flatMap((document) => document.errors)[0]
  if (issue) throw new Error(issue.message)
  const objects = documents.filter((document) => document.contents).map((document) => document.toJS())
  if (!objects.length) throw new Error(msg('没有可部署的 Kubernetes 资源'))
  return objects
}
