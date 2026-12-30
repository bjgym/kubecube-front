import { msg } from '@/shell/i18n/messages'

export const IDE_PRESET_LANGUAGES = ['go', 'java', 'python', 'node'] as const
export type IdePresetLanguage = (typeof IDE_PRESET_LANGUAGES)[number]

export const IDE_PRESET_ARCHS = ['amd64', 'arm64'] as const
export type IdePresetArch = (typeof IDE_PRESET_ARCHS)[number]

export const IDE_PRESET_MAX_BYTES = 512 * 1024 * 1024
export const IDE_PRESET_SHA256_PATTERN = /^[a-f0-9]{64}$/

export interface IdePreset {
  language: string
  arch: string
  version: string
  sha256: string
  size: number
}

export interface IdePresetList {
  items: IdePreset[]
}

export interface IdePresetUploadInput {
  language: string
  arch: string
  sha256: string
  file: Blob
}

export function isIdePresetLanguage(value: string): value is IdePresetLanguage {
  return (IDE_PRESET_LANGUAGES as readonly string[]).includes(value)
}

export function isIdePresetArch(value: string): value is IdePresetArch {
  return (IDE_PRESET_ARCHS as readonly string[]).includes(value)
}

export function isValidIdePresetSha256(value: string): boolean {
  return IDE_PRESET_SHA256_PATTERN.test(value)
}

export function idePresetKey(language: string, arch: string): string {
  return `${language}/${arch}`
}

export function findIdePreset(items: IdePreset[] | undefined, language: string, arch: string): IdePreset | undefined {
  return items?.find((item) => item.language === language && item.arch === arch)
}

export function idePresetFileError(file?: Pick<Blob, 'size'> | null): string | undefined {
  if (!file) return msg('请选择 .tar.gz 离线预设包')
  if (file.size <= 0) return msg('文件为空，请重新选择')
  if (file.size > IDE_PRESET_MAX_BYTES) return msg('离线预设包不能超过 512 MiB')
  return undefined
}

export function idePresetUploadValidationError(input: IdePresetUploadInput): string | undefined {
  if (!isIdePresetLanguage(input.language)) return msg('不支持的语言：{{0}}', input.language || '—')
  if (!isIdePresetArch(input.arch)) return msg('不支持的架构：{{0}}', input.arch || '—')
  if (!isValidIdePresetSha256(input.sha256)) return msg('请输入 64 位小写十六进制 SHA-256 摘要')
  return idePresetFileError(input.file)
}

export function idePresetUploadPath(language: string, arch: string): string {
  return `/v1/tool-source/ide-presets/${encodeURIComponent(language)}/${encodeURIComponent(arch)}.tar.gz`
}
