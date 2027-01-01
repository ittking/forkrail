import { useTranslation } from 'react-i18next'

import { ChartSkeleton, PageSkeleton } from '#/components/skeletons'
import { Skeleton } from '#/components/ui/skeleton'

export function UsagePending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.usage')}>
      <ChartSkeleton />
      <Skeleton className="mt-6 h-48 rounded-2xl" />
    </PageSkeleton>
  )
}
