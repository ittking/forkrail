import { useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { ArrowDown, ArrowRight, GitBranch, RadioTower, Server } from 'lucide-react'
import { BrandBackdrop } from '#/site/landing/Backdrop'
import { FrameSection } from '#/site/landing/Frame'
import { InstallActions } from '#/site/landing/InstallActions'

export function HeroSection() {
  const tx = useSiteText()
  const flow = [
    { icon: GitBranch, label: tx('Your repository'), note: tx('Push from GitHub or deploy from the CLI.') },
    { icon: Server, label: tx('Orbit on your VPS'), note: tx('Builds, the router, app processes and logs run on your server.') },
    { icon: RadioTower, label: tx('Your domains'), note: tx('Preview and production URLs with automatic TLS.') },
  ]

  return (
    <FrameSection topRule={false} className="-mt-16 overflow-hidden" inner="px-5 pt-28 pb-12 sm:px-10 sm:pt-32 sm:pb-16" backdrop={<BrandBackdrop />}>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center lg:gap-12">
        <div className="min-w-0 lg:col-span-7">
          <div className="inline-flex items-center gap-2 font-mono text-xs tracking-wide text-signal-ink uppercase">
            <span className="size-2 rounded-sm bg-signal-mark" />
            {tx('Open-source VPS hosting')}
          </div>
          <h1 className="font-statement mt-5 max-w-[15ch] text-[clamp(2.4rem,5.6vw,4.6rem)] leading-[1.03] text-foreground">
            {tx('Deploy websites and APIs on your own VPS.')}
          </h1>
          <p className="mt-5 max-w-[52ch] text-base leading-relaxed text-muted-foreground sm:text-[17px]">
            {tx('Go from a Git push to a preview URL. Ship to production, roll back a release, and monitor CPU, memory, and traffic from one dashboard.')}
          </p>
          <InstallActions className="mt-8" more={
            <Link to="/docs/server" className="group inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
              {tx('VPS setup guide')}
              <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
            </Link>
          } />
        </div>

        <figure className="rounded-xl border border-border bg-background/75 p-5 backdrop-blur-sm sm:p-6 lg:col-span-5">
          <figcaption className="mb-5 font-mono text-xs tracking-wide text-subtle uppercase">{tx('From code to production')}</figcaption>
          <ol>
            {flow.map(({ icon: Icon, label, note }, index) => (
              <li key={label}>
                {index > 0 && <ArrowDown aria-hidden="true" className="my-2 ml-5 size-4 text-subtle" />}
                <div className={index === 1 ? 'flex gap-3 rounded-md border border-signal-line bg-signal-soft px-3 py-3.5' : 'flex gap-3 rounded-md border border-border bg-card px-3 py-3.5'}>
                  <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-signal-ink" />
                  <div>
                    <div className="font-heading text-base text-foreground">{label}</div>
                    <p className="mt-1 text-sm text-muted-foreground">{note}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </figure>
      </div>
    </FrameSection>
  )
}
