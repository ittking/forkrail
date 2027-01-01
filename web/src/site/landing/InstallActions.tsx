import { useTranslation } from 'react-i18next'
import { copyText } from '#/lib/clipboard'
import { useSiteText } from '#/site/localize'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, Check, Copy, Download } from 'lucide-react'
import { GithubMark } from '#/site/brand'
import { GITHUB_URL, INSTALL_COMMAND, MAC_DOWNLOAD, WINDOWS_INSTALL_COMMAND } from '#/site/links'
import { showInstall } from '#/site/platform'
import { Button } from '#/site/ui/button'
import { cn } from '#/lib/utils'

/** A one-line install, with a copy button. The command scrolls inside its box on narrow screens. */
function CommandLine({ command, prompt, className }: { command: string; prompt: string; className?: string }) {
  const tx = useSiteText()
  const [copied, setCopied] = useState(false)

  const { t } = useTranslation()
  const copy = () => void copyText(command, t, () => {
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  })

  return (
    <div
      className={cn(
        'h-11 min-w-0 items-stretch rounded-md border border-input bg-background/60 font-mono text-[13px] text-foreground backdrop-blur-sm',
        className,
      )}
    >
      <code className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto pr-8 pl-4 whitespace-nowrap [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] [scrollbar-width:none] sm:pr-3 sm:[mask-image:none] [&::-webkit-scrollbar]:hidden">
        <span aria-hidden="true" className="text-signal-ink select-none">
          {prompt}
        </span>
        <span>{command}</span>
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? tx('Copied') : tx('Copy the install command')}
        className="flex w-11 shrink-0 cursor-pointer items-center justify-center border-l border-input text-subtle transition-colors hover:text-foreground"
      >
        {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}

/**
 * The install for the visitor's computer: the curl line on macOS and Linux, the PowerShell line on
 * Windows. Both are in the page; CSS shows the one `<html data-install>` names (site/platform.ts).
 */
export function InstallCommand({ className }: { className?: string }) {
  return (
    <>
      <CommandLine command={INSTALL_COMMAND} prompt="$" className={cn('flex install-windows:hidden', className)} />
      <CommandLine command={WINDOWS_INSTALL_COMMAND} prompt="PS>" className={cn('hidden install-windows:flex', className)} />
    </>
  )
}

/** Forkrail.app: the same installer in a window of its own. Shown on Macs only. */
export function MacDownload({ className }: { className?: string }) {
  const tx = useSiteText()
  return (
    <Button asChild size="lg" className={cn('group hidden h-11 px-5 text-[14px] os-mac:inline-flex', className)}>
      <a href={MAC_DOWNLOAD} title={tx("Forkrail.dmg · macOS 12 or later · Apple silicon and Intel")}>
        <Download className="size-4 transition-transform group-hover:translate-y-0.5" />
        {tx("Download for Mac")}
      </a>
    </Button>
  )
}

const switchLink = 'cursor-pointer underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-current'

/** The way in: the install command and the Mac app, then the next step and the public repository. */
export function InstallActions({ more, className }: { more?: ReactNode; className?: string }) {
  const tx = useSiteText()
  return (
    <div className={className}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <InstallCommand className="sm:w-[440px]" />
        <MacDownload />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
        <span>
          {tx("Then run")} <code className="font-mono text-[12.5px] text-foreground">forkrail install</code>{tx('.')}{' '}
          <button type="button" onClick={() => showInstall('windows')} className={cn(switchLink, 'install-windows:hidden')}>
            {tx("On Windows?")}
          </button>
          <button type="button" onClick={() => showInstall('unix')} className={cn(switchLink, 'hidden install-windows:inline')}>
            {tx("On macOS or Linux?")}
          </button>
        </span>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          className="group inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
        >
          <GithubMark className="size-3.5" />
          {tx("View on GitHub")}
          <ArrowUpRight className="size-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </a>
        {more}
      </div>
    </div>
  )
}
