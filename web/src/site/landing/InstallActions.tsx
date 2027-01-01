import { useTranslation } from 'react-i18next'
import { copyText } from '#/lib/clipboard'
import { useSiteText } from '#/site/localize'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, Check, Copy } from 'lucide-react'
import { GithubMark } from '#/site/brand'
import { GITHUB_URL, installCommand, siteOriginFrom } from '#/site/links'
import { useMatches } from '@tanstack/react-router'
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

/** The CLI installer for the first supported release platform. */
export function InstallCommand({ className }: { className?: string }) {
  const origin = siteOriginFrom(useMatches())
  return <CommandLine command={installCommand(origin)} prompt="$" className={cn('flex', className)} />
}

export function InstallActions({ more, className }: { more?: ReactNode; className?: string }) {
  const tx = useSiteText()
  return (
    <div className={className}>
      <InstallCommand className="sm:w-[440px]" />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
        <span>
          {tx('Ubuntu 24.04 (Linux x86_64)')}{tx('.')}{' '}
          {tx("Then run")} <code className="font-mono text-[12.5px] text-foreground">orbit install</code>{tx('.')}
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
