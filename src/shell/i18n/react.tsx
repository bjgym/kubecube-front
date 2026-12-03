import type { ReactNode } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import type { I18nService } from './i18n-service.ts'

export function I18nProvider({ i18n, children }: { i18n: I18nService; children: ReactNode }) {
  return <I18nextProvider i18n={i18n.instance}>{children}</I18nextProvider>
}

export function useT() {
  const { t } = useTranslation()
  return t
}

export type TFunction = ReturnType<typeof useT>
