import { useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'

/** What a team moving from a managed platform keeps. Every item here is released. */

export function ParitySection() {
  const tx = useSiteText()
  const FEATURES = [
    { name: tx('Git push deploys'), note: tx('GitHub App, every branch'), to: '/docs/deploy-from-github' },
    { name: tx('Preview URLs'), note: tx('one per branch and pull request'), to: '/docs/deploy-from-github#branch-urls' },
    { name: tx('Instant rollbacks'), note: tx('immutable deployments'), to: '/docs/deployments-and-rollbacks' },
    { name: tx('Custom domains'), note: tx('automatic TLS certificates'), to: '/docs/domains' },
    { name: tx('Environment variables'), note: tx('per environment and branch, encrypted'), to: '/docs/environment-variables' },
    { name: tx('Cron schedules'), note: tx('from your existing config'), to: '/docs/cron-schedules' },
    { name: tx('Firewall'), note: tx('rules, rate limits, bot challenge'), to: '/docs/firewall' },
    { name: tx('Deployment protection'), note: tx('private previews and share links'), to: '/docs/deployment-protection' },
    { name: tx('Logs and observability'), note: tx('every request, searchable'), to: '/docs/logs-and-observability' },
    { name: tx('Image optimization'), note: tx('plus middleware and skew protection'), to: '/docs/image-optimization' },
    { name: tx('Resource monitoring'), note: tx('CPU, memory and traffic'), to: '/docs/logs-and-observability#resources' },
    { name: tx('Team access'), note: tx('Team roles and sign-in'), to: '/docs/team-and-sign-in' },
    { name: tx('Redirects, rewrites, headers'), note: tx('your routing rules, as written'), to: '/docs/routing' },
    { name: tx('Functions in api/'), note: tx('Node and Python side by side'), to: '/docs/functions' },
    { name: tx('Notifications and webhooks'), note: tx('deployment events and alerts'), to: '/docs/notifications' },
    { name: tx('Persistent data'), note: tx('volumes and database connections'), to: '/docs/server-data' },
  ]

  return (
    <>
      <FrameSection>
        <SectionIntro
          eyebrow={tx("Built for self-hosting")}
          title={tx("Deploy, operate and protect your apps.")}
          lead={tx("The tools for everyday delivery and operations, built into your Orbit server.")}
        />
      </FrameSection>
      <FrameSection inner="p-0">
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <li key={f.name} className="-mr-px -mb-px border-r border-b border-border">
              <Link
                to={f.to}
                className="group flex h-full items-start gap-3.5 px-5 py-6 transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset sm:px-7"
              >
                <span className="mt-[7px] size-2 shrink-0 rounded-[2px] bg-signal-mark transition-transform duration-200 group-hover:rotate-45" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[15px] font-medium text-foreground transition-colors group-hover:text-signal-ink">
                      {f.name}
                    </span>
                    <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-subtle opacity-50 transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-signal-ink group-hover:opacity-100" />
                  </div>
                  <div className="mt-0.5 text-[13.5px] text-muted-foreground">{f.note}</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        <div className="px-5 py-5 sm:px-10">
          <Link
            to="/compare/vercel"
            className="group inline-flex items-center gap-1.5 text-sm font-medium text-signal-ink transition-opacity hover:opacity-80"
          >
            {tx("See the full comparison")}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </FrameSection>
    </>
  )
}
