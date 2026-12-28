import { getI18n } from 'react-i18next'
import { createContext, useContext } from 'react'
import type { i18n } from 'i18next'

// The original Chinese copy is the key and the fallback. Only look up UI
// strings passed by the caller. Substitutions (names, logs, YAML, etc.) are
// inserted once, after lookup, and never interpreted as translation keys.
function messagesFor(instance?: i18n, language = instance?.language): Record<string, string> | undefined {
  return language === 'en' ? instance?.getResourceBundle(language, 'messages') : undefined
}

function translate(messages: Record<string, string> | undefined, source: string, values: unknown[]): string {
  const text = messages && Object.hasOwn(messages, source) ? messages[source] : source
  if (!values.length) return text
  return text.replace(/\{\{(\d+)\}\}/g, (_, index) => String(values[Number(index)]))
}

// Domain formatters, event callbacks and plugin metadata run outside React.
export function msg(source: string, ...values: unknown[]): string {
  return translate(messagesFor(getI18n()), source, values)
}

export function messageFormatter(instance: i18n, language: string) {
  const messages = messagesFor(instance, language)
  return (source: string, ...values: unknown[]) => translate(messages, source, values)
}

export const MessageContext = createContext(msg)

export function useMessage() {
  return useContext(MessageContext)
}
