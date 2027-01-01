import { useSiteContent, useSiteText } from '#/site/localize'
import { siteContent, siteText } from '#/site/content'
import { useEffect } from 'react'
import { useNavigate } from '#/site/router'
import { BookOpen, GitCompare, Hash, Terminal } from 'lucide-react'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '#/site/ui/command'
import { docHref } from '#/site/data/docs'
import { FrameworkMark } from '#/site/brand'

export function CommandSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const current = useSiteContent()
  const { DOC_PAGES, FRAMEWORK_GUIDES, COMPARISONS } = current
  // Match either language, regardless of the selected interface language.
  const other = siteContent(current === siteContent('en') ? 'zh-CN' : 'en')
  const tx = useSiteText()
  const CLI_SHORTCUTS = [
    { cmd: 'forkrail --prod', desc: 'Build, warm workers, and ship to production', to: '/docs/quickstart' },
    { cmd: 'forkrail rollback <project>', desc: 'Instant rollback (~5 seconds) to previous deployment', to: '/docs/deployments-and-rollbacks' },
    { cmd: 'forkrail logs <project> --app --follow', desc: 'Live tail ClickHouse request & console logs', to: '/docs/logs-and-observability' },
    { cmd: 'forkrail firewall import <project> vercel-firewall.json', desc: 'Import Vercel firewall configuration verbatim', to: '/docs/firewall' },
    { cmd: 'forkrail spend show', desc: 'Inspect metered AWS spend against monthly budgets', to: '/docs/spend-budgets' },
    { cmd: 'forkrail login <dashboard-url>', desc: 'Authenticate terminal through your team GitHub sign-in', to: '/docs/team-and-sign-in' },
    { cmd: 'forkrail protection bypass add <project> --env', desc: 'Let tests and monitors into protected previews', to: '/docs/deployment-protection' },
    { cmd: 'forkrail cache invalidate -p <project> --tag <tags>', desc: 'Purge cached pages and answers by tag', to: '/docs/caching' },
    { cmd: 'forkrail redirects import <project> redirects.csv', desc: 'Bulk redirects without a redeploy', to: '/docs/routing' },
    { cmd: 'forkrail project <project> --memory 1024', desc: 'Change function memory, timeout and concurrency', to: '/docs/functions' },
  ]

  const navigate = useNavigate()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.isComposing && !e.repeat && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command label={tx('Search forkrail')}>
        <CommandInput placeholder={tx("Search docs, frameworks, comparisons, or CLI commands…")} />
        <CommandList label={tx('Search results')}>
          <CommandEmpty>{tx("No matching pages or commands.")}</CommandEmpty>

          <CommandGroup heading={tx("Framework Guides")}>
            {FRAMEWORK_GUIDES.map((f, i) => (
              <CommandItem
                key={f.slug}
                value={`framework:${f.slug}`}
                keywords={[f.name, f.category, siteText(f.category), ...[f, other.FRAMEWORK_GUIDES[i]].flatMap((guide) =>
                  [guide.headline, guide.shortNote, guide.summary.replaceAll('`', '')])]}
                onSelect={() => go(`/frameworks/${f.slug}`)}
              >
                <FrameworkMark framework={f.slug} className="size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">{f.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{f.shortNote}</div>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-subtle">
                  {f.beta ? tx('Beta') : tx('Guide')}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading={tx("Documentation")}>
            {DOC_PAGES.map((page, i) => (
              <CommandItem
                key={page.slug}
                value={`doc:${page.slug}`}
                keywords={[page.category, siteText(page.category), ...[page, other.DOC_PAGES[i]].flatMap((p) =>
                  [p.title, p.nav ?? '', p.summary, ...p.sections.map((s) => s.title)])]}
                onSelect={() => go(docHref(page.slug))}
              >
                <BookOpen className="size-4 shrink-0 text-signal-ink" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">{page.title}</div>
                  <div className="truncate text-xs text-muted-foreground">{page.summary.replaceAll('`', '')}</div>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-subtle">{tx(page.category)}</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading={tx("Docs Sections")}>
            {DOC_PAGES.flatMap((page, i) =>
              page.sections.map((sec, j) => ({
                alternate: other.DOC_PAGES[i].sections[j].title,
                page,
                sec,
              })),
            ).map(({ page, sec, alternate }) => (
              <CommandItem
                key={`${page.slug}-${sec.id}`}
                value={`section:${page.slug}#${sec.id}`} keywords={[sec.title, page.title, alternate]}
                onSelect={() => go(page.slug === 'introduction' ? `/docs#${sec.id}` : `/docs/${page.slug}#${sec.id}`)}
              >
                <Hash className="size-3.5 shrink-0 text-subtle" />
                <span className="truncate font-medium">{sec.title}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{page.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading={tx("Comparisons")}>
            <CommandItem value="compare overview vercel netlify aws" keywords={['All Comparisons Overview', siteText('All Comparisons Overview')]} onSelect={() => go('/compare')}>
              <GitCompare className="size-4 shrink-0 text-signal-ink" />
              <span className="font-medium">{tx("All Comparisons Overview")}</span>
            </CommandItem>
            {COMPARISONS.map((c, i) => (
              <CommandItem key={c.slug} value={`compare:${c.slug}`} keywords={[c.name, siteText(c.name), ...[c, other.COMPARISONS[i]].flatMap((comparison) =>
                [comparison.headline, comparison.tagline]), siteText('Compare')]} onSelect={() => go(`/compare/${c.slug}`)}>
                <GitCompare className="size-4 shrink-0 text-signal-ink" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{tx('forkrail vs {name}').replace('{name}', tx(c.name))}</div>
                  <div className="truncate text-xs text-muted-foreground">{c.tagline}</div>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading={tx("CLI Commands")}>
            {CLI_SHORTCUTS.map((item) => (
              <CommandItem key={item.cmd} value={item.cmd} keywords={[item.desc, siteText(item.desc)]} onSelect={() => go(item.to)}>
                <Terminal className="size-3.5 shrink-0 text-subtle" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-xs text-foreground">{item.cmd}</div>
                  <div className="truncate text-xs text-muted-foreground">{tx(item.desc)}</div>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
