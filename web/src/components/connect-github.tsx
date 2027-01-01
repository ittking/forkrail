import { useTranslation } from 'react-i18next'
/*
 * What an install without a GitHub App shows in place of its repositories. On a server of one's own
 * its owner makes the app from here: the form posts to the server (server/auth.ts, `startApp`),
 * which sends the browser on to GitHub with everything filled in. On AWS the CLI makes it.
 */

import { useState } from 'react'

import { GithubMark } from '#/components/logos'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { onServer } from '#/lib/place'
import { useRole } from '#/lib/roles'

/** `from`: where to come back to once GitHub has it, a project's name or the New project page's (lib/git.ts). */
export function NoGithubApp({ from }: { from?: string }) {
  const { t: tr } = useTranslation()
  const role = useRole()
  if (!onServer) {
    return (
      <p className="max-w-2xl text-sm text-muted-foreground">
        {tr('settings.thisInstallHasNoGithubApp')} <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-xs text-foreground">forkrail git setup</code> {tr('settings.inATerminalOneClickOn')}
      </p>
    )
  }
  if (role !== 'Owner') return <p className="max-w-2xl text-sm text-muted-foreground">{tr('settings.githubIsnTConnectedToThis')}</p>
  return (
    <div className="flex max-w-2xl flex-wrap items-center justify-between gap-4 rounded-xl border px-4 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium">{tr('settings.connectGithubToThisServer')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{tr('settings.githubMakesAnAppForThis')}</p>
      </div>
      <ConnectForm from={from} />
    </div>
  )
}

/** `again`: in place of the app the server has. */
export function ConnectForm({ from, again }: { from?: string; again?: boolean }) {
  const { t: tr } = useTranslation()
  const [org, setOrg] = useState(false)
  return (
    <form method="post" action="/auth/github/app" className="flex flex-col items-start gap-2">
      {from && <input type="hidden" name="from" value={from} />}
      {again && <input type="hidden" name="replace" value="1" />}
      {org && <Input name="org" required autoFocus pattern="[A-Za-z0-9\-]{1,39}" title={tr('settings.lettersDigitsAndDashes')} placeholder={tr('settings.organizationOnGithub')} aria-label={tr('settings.organizationOnGithub')} autoComplete="off" spellCheck={false} className="w-56" />}
      <Button type="submit" variant={again ? 'outline' : 'default'} size={again ? 'sm' : 'default'}>
        <GithubMark />
        {again ? tr('settings.makeANewApp') : tr('settings.connectGithub')}
      </Button>
      <button type="button" onClick={() => setOrg(!org)} className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        {org ? tr('settings.underMyOwnAccount') : tr('settings.underAnOrganization')}
      </button>
    </form>
  )
}
