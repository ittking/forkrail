import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'

import type { Locale } from '#/i18n/detect'
import createMessages from '#/i18n/modules/create.json'
import { Page } from '#/components/common'
import { NewProjectWays, Templates } from '#/components/new-project'

export const Route = createFileRoute('/_app/new')({
  // `template` opens that template's dialog, `open` that way in (git, terminal): from the Projects page with none yet.
  validateSearch: (search: Record<string, unknown>): { template?: string; open?: 'git' | 'terminal' } => ({
    ...(typeof search.template === 'string' ? { template: search.template } : {}),
    ...(search.open === 'git' || search.open === 'terminal' ? { open: search.open } : {}),
  }),
  head: ({ matches }) => ({ meta: [{ title: createMessages.newProjectPageTitle[(matches[0]?.loaderData as { locale?: Locale } | undefined)?.locale === 'zh-CN' ? 1 : 0] }] }),
  component: NewProject,
})

function NewProject() {
  const { t } = useTranslation()
  const { template, open } = Route.useSearch()
  return (
    <Page className="max-w-[1080px]">
      <div className="mb-8">
        <h1 className="display text-3xl">{t('create.newProject')}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{t('create.newProjectIntro')}</p>
      </div>
      <NewProjectWays start={open} />
      <Templates named={template} />
    </Page>
  )
}
