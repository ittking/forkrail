import { onServer } from '#/lib/place'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { CircleAlert, RotateCw } from 'lucide-react'

import { Button } from '#/components/ui/button'

/** What a page shows when its data can't be read: the reason, and how to fix the usual ones. */
export function LoadError({ error, reset }: ErrorComponentProps) {
  const { t, i18n } = useTranslation()
  const router = useRouter()
  const message = error instanceof Error ? error.message : String(error)
  const translated = localizeError(message, i18n.language)
  const hint = onServer ? null :
    /token|credential|expired|login|ExpiredToken|Could not load credentials/i.test(message)
      ? t('shared.login')
      : /analytics box|ECONNREFUSED|ETIMEDOUT/i.test(message)
        ? t('shared.analytics')
        : null
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center px-6 py-24 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-error-soft text-error">
        <CircleAlert className="size-5" />
      </span>
      <h1 className="mt-4 text-lg font-semibold">{t('shared.load')}</h1>
      <p className="mt-2 font-mono text-xs break-words text-muted-foreground">{translated}</p>
      {translated !== message && (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('shared.details')}</summary>
          <p className="mt-2 font-mono break-words">{message}</p>
        </details>
      )}
      {hint && <p className="mt-3 text-sm">{hint}</p>}
      <Button
        className="mt-6"
        variant="outline"
        onClick={() => {
          reset()
          router.invalidate()
        }}
      >
        <RotateCw />
        {t('shared.retry')}
      </Button>
    </div>
  )
}
