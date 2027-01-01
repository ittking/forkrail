/*
 * One line at the top of the Firewall's DDoS tab: the protection an install
 * runs is on from the start and its own to change, and Forkrail Cloud is the
 * place for more. Its own file, so a dashboard that is Forkrail Cloud’s leaves
 * it out.
 */

import { Trans, useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'

import { SITE_ORIGIN } from '#/site/links'

export function DdosNote() {
  const { t } = useTranslation()
  return (
    <p className="mb-4 text-sm text-muted-foreground">
      <Trans t={t} i18nKey="fire.ddosBasicPricing" components={{
        cloud: <a href={`${SITE_ORIGIN}/pricing`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline" />,
        external: <ExternalLink className="size-3" />,
      }} />
    </p>
  )
}
