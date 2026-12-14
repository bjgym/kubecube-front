import { ConfigProvider } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/en'
import 'dayjs/locale/zh-cn'
import type { ReactNode } from 'react'
import { antdThemeConfig } from './design-tokens.ts'
import type { Locale } from './i18n/i18n-service.ts'

export function AntdProvider({ isDark, locale, children }: { isDark: boolean; locale: Locale; children: ReactNode }) {
  dayjs.locale(locale === 'en' ? 'en' : 'zh-cn')
  return (
    <ConfigProvider
      locale={locale === 'en' ? enUS : zhCN}
      theme={antdThemeConfig(isDark)}
      modal={{
        styles: {
          wrapper: {
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'flex-start',
            overflow: 'hidden',
          },
          container: {
            display: 'flex',
            flexDirection: 'column',
            maxHeight: 'calc(100dvh - 106px)',
            marginTop: -40,
            marginBottom: 24,
          },
          body: { flex: 1, minHeight: 0, overflowY: 'auto' },
        },
      }}
    >
      {children}
    </ConfigProvider>
  )
}
