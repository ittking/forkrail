import { useTranslation } from 'react-i18next'
import { siteContent, siteText } from './content'

const english = (text: string) => text
export function useSiteText() {
  const { i18n } = useTranslation()
  return i18n.language === 'zh-CN' ? siteText : english
}

export function useSiteContent() {
  const { i18n } = useTranslation()
  return siteContent(i18n.language)
}
