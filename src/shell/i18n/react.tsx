import { useMemo, type ReactNode } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import type { I18nService, Locale } from './i18n-service.ts'
import { MessageContext, messageFormatter } from './messages'

export function I18nProvider({ i18n, locale, children }: { i18n: I18nService; locale: Locale; children: ReactNode }) {
  const format = useMemo(() => messageFormatter(i18n.instance, locale), [i18n, locale])
  return (
    <I18nextProvider i18n={i18n.instance}>
      <MessageContext.Provider value={format}>{children}</MessageContext.Provider>
    </I18nextProvider>
  )
}

export function useT() {
  const { t } = useTranslation()
  return t
}

export type TFunction = ReturnType<typeof useT>
