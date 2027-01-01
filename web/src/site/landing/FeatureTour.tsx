import { useState } from 'react'
import { Activity, ArrowRight, GitBranch, ScanLine, ShieldCheck } from 'lucide-react'
import { useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'
import { cn } from '#/lib/utils'

export function FeatureTour() {
  const tx = useSiteText()
  const features = [
    {
      id: 'deployments', icon: GitBranch, label: tx('Deployments'), title: tx('Preview, publish and roll back.'),
      body: tx('Build each push on your VPS. Test the preview before publishing it to production, and switch back to a previous deployment when needed.'),
      items: [tx('Pull request previews'), tx('Production releases'), tx('Rollback history')], to: '/docs/deployments-and-rollbacks',
    },
    {
      id: 'logs', icon: ScanLine, label: tx('Logs'), title: tx('Follow a request through your stack.'),
      body: tx('Search request and application logs, check errors and latency, and follow build output as it arrives.'),
      items: [tx('Build output'), tx('Request logs'), tx('Application logs')], to: '/docs/logs-and-observability',
    },
    {
      id: 'resources', icon: Activity, label: tx('Resource monitoring'), title: tx('See how your VPS is doing.'),
      body: tx('Follow resource use alongside request traffic and errors. Use those signals to decide when your apps need more capacity.'),
      items: [tx('CPU utilization'), tx('Memory usage'), tx('Request traffic')], to: '/docs/logs-and-observability#resources',
    },
    {
      id: 'firewall', icon: ShieldCheck, label: tx('Firewall'), title: tx('Control who reaches your apps.'),
      body: tx('Set firewall rules and rate limits at the router. Require sign-in for private deployments and share previews with the people who need them.'),
      items: [tx('Firewall rules'), tx('Rate limits'), tx('Protected previews')], to: '/docs/firewall',
    },
  ]
  const [active, setActive] = useState(0)
  const feature = features[active]

  return (
    <FrameSection id="features">
      <SectionIntro eyebrow={tx('The platform')} title={tx('What you can do on your VPS.')} />
      <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label={tx('Explore platform features')}>
        {features.map(({ id, icon: Icon, label }, index) => (
          <button key={id} type="button" aria-pressed={active === index} aria-controls="feature-overview"
            onClick={() => setActive(index)}
            className={cn('inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring', active === index ? 'border-signal-line bg-signal-soft text-signal-ink' : 'border-border text-muted-foreground hover:bg-muted')}>
            <Icon aria-hidden="true" className="size-4" />
            {label}
          </button>
        ))}
      </div>
      <div id="feature-overview" className="mt-4 grid gap-6 rounded-lg border border-border bg-card p-5 sm:p-8 md:grid-cols-2">
        <div>
          <h3 className="font-heading text-xl text-foreground">{feature.title}</h3>
          <p className="mt-3 max-w-[48ch] text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
          <Link to={feature.to} className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-signal-ink hover:underline">
            {tx('Read the documentation')}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
        <ul className="grid gap-2">
          {feature.items.map((item) => (
            <li key={item} className="flex items-center gap-3 rounded-md border border-border bg-canvas px-4 py-2.5 text-sm text-foreground">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-signal-mark" />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </FrameSection>
  )
}
