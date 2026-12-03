import { ConfigProvider, theme as antdTheme } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/en'
import 'dayjs/locale/zh-cn'
import type { ReactNode } from 'react'
import type { Locale } from './i18n/i18n-service.ts'

export const lightTokens = {
  colorBgLayout: '#f4f7f8',
  colorBgContainer: '#ffffff',
  colorBgElevated: '#ffffff',
  colorBorder: '#d7e0e3',
  colorBorderSecondary: '#e6ecee',
  colorSplit: '#e6ecee',
  colorFillQuaternary: '#edf4f4',
  colorText: '#1d292c',
  colorTextSecondary: '#5d6d70',
  colorTextTertiary: '#849296',
  colorPrimary: '#0f6f75',
  colorInfo: '#326b9f',
  colorLink: '#0f6f75',
  colorSuccess: '#17835c',
  colorWarning: '#c07817',
  colorError: '#c83b3b',
  colorPrimaryBg: '#dff3f2',
  colorPrimaryBorder: '#9ad4cf',
  colorPrimaryHover: '#0a555a',
  controlOutline: 'rgba(15, 111, 117, 0.12)',
  borderRadius: 8,
  borderRadiusLG: 12,
  colorBgMask: 'rgba(21, 32, 35, 0.42)',
  fontFamily: "'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
}

export const darkTokens = {
  ...lightTokens,
  colorBgLayout: '#12191b',
  colorBgContainer: '#1a2326',
  colorBgElevated: '#202b2e',
  colorBorder: '#36464a',
  colorBorderSecondary: '#2b383c',
  colorSplit: '#2b383c',
  colorFillQuaternary: '#253236',
  colorText: '#e7eeee',
  colorTextSecondary: '#b0bdc0',
  colorTextTertiary: '#829296',
  colorPrimary: '#62c2bd',
  colorInfo: '#80aede',
  colorLink: '#62c2bd',
  colorSuccess: '#52c995',
  colorWarning: '#e2a84d',
  colorError: '#ef7777',
  colorPrimaryBg: '#1d3b3d',
  colorPrimaryBorder: '#3b7370',
  colorPrimaryHover: '#8ad8d3',
  colorTextLightSolid: '#102123',
  controlOutline: 'rgba(98, 194, 189, 0.16)',
  colorBgMask: 'rgba(0, 0, 0, 0.56)',
}

export function AntdProvider({ isDark, locale, children }: { isDark: boolean; locale: Locale; children: ReactNode }) {
  dayjs.locale(locale === 'en' ? 'en' : 'zh-cn')
  return (
    <ConfigProvider
      locale={locale === 'en' ? enUS : zhCN}
      theme={{
        token: isDark ? darkTokens : lightTokens,
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        components: {
          Table: { headerBg: 'transparent', headerColor: 'var(--color-text-sub)' },
          Drawer: { zIndexPopup: 1000 },
        },
      }}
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
