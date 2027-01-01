import { useTranslation } from 'react-i18next'

export function DdosNote() {
  const { t } = useTranslation()
  return <p className="mb-4 text-sm text-muted-foreground">{t('fire.ddosBasic')}</p>
}
