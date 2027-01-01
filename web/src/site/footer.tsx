import { useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { Moon, Sun } from 'lucide-react'
import { GithubMark, Wordmark } from '#/site/brand'
import { GITHUB_URL } from '#/site/links'
import { useMatches } from '@tanstack/react-router'
import { useTheme } from '#/site/theme'

/** `href` links leave the site's router: for another site. */

export function Footer() {
  const tx = useSiteText()
  const consoleOrigin = (useMatches()[0]?.loaderData as { consoleOrigin?: string } | undefined)?.consoleOrigin
  const COLUMNS: { title: string; links: { label: string; to?: string; href?: string; sameTab?: boolean }[] }[] = [
    {
      title: tx('Product'),
      links: [
        { label: tx('How it works'), to: '/#features' },
        { label: tx('Frameworks'), to: '/frameworks' },
        { label: tx('Resource monitoring'), to: '/docs/logs-and-observability#resources' },
        { label: tx('Sign in'), href: `${consoleOrigin ?? ''}/sign-in`, sameTab: true },
      ],
    },
    {
      title: tx('Docs'),
      links: [
        { label: tx('VPS setup guide'), to: '/docs/server' },
        { label: tx('How orbit works'), to: '/docs/how-orbit-works' },
        { label: tx('Moving from Vercel'), to: '/docs/moving-from-vercel' },
        { label: tx('CLI'), to: '/docs/cli' },
      ],
    },
    {
      title: tx('Compare'),
      links: [
        { label: tx('vs Vercel'), to: '/compare/vercel' },
        { label: tx('vs Netlify'), to: '/compare/netlify' },
        { label: tx('vs a manually managed VPS'), to: '/compare/vps-diy' },
      ],
    },
  ]

  const { theme, toggleTheme } = useTheme()

  return (
    <footer className="border-t border-border">
      <div className="frame mx-auto px-5 pt-14 pb-10 sm:px-10">
        <div className="grid grid-cols-2 gap-x-8 gap-y-10 md:grid-cols-12">
          <div className="col-span-2 md:col-span-5">
            <Wordmark />
            <p className="mt-4 max-w-[34ch] text-sm leading-relaxed text-muted-foreground">
              {tx("Open-source hosting for websites and APIs on your own VPS.")}
            </p>
          </div>

          {COLUMNS.map((col) => (
            <div key={col.title} className="md:col-span-2 md:last:col-span-3">
              <div className="font-mono text-[11px] tracking-wide text-subtle uppercase">{col.title}</div>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    {l.href ? (
                      <a
                        href={l.href}
                        {...(!l.sameTab && l.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}
                        className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {l.label}
                      </a>
                    ) : (
                      <Link to={l.to ?? '/'} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-border pt-6 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
          <span>{tx("© 2026 orbit. Vercel, Netlify, Render, Railway, Heroku and Northflank are trademarks of their owners.")}</span>
          <div className="flex items-center gap-5">
            <a
              href="/llms.txt"
              className="font-mono text-muted-foreground transition-colors hover:text-foreground"
            >
              llms.txt
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              aria-label={tx("orbit on GitHub")}
              className="inline-flex items-center text-muted-foreground transition-colors hover:text-foreground"
            >
              <GithubMark className="size-3.5" />
            </a>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? tx('Switch to light mode') : tx('Switch to dark mode')}
              className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
              <span>{theme === 'dark' ? tx('Light') : tx('Dark')}</span>
            </button>
          </div>
        </div>
      </div>
    </footer>
  )
}
