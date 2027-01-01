import { useSiteText } from '#/site/localize'
import type { ReactNode } from 'react'
import { Check, GitPullRequest } from 'lucide-react'
import { OrbitLogo } from '#/site/brand'
import { SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'

/** Small, plain pictures of what each step looks like when it is done. */
function ServerMock() {
  const tx = useSiteText()
  return (
    <div className="rounded-md border border-border bg-background/70 p-4 font-mono text-[12px]">
      <div className="flex items-center justify-between text-muted-foreground">
        <span>{tx("Your VPS")}</span>
        <span className="text-subtle">{tx("Ubuntu 24.04")}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {[tx('Router'), tx('Build service')].map((r) => (
          <div key={r} className="rounded-[4px] border border-border px-3 py-2">
            <div className="text-foreground">{r}</div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-success">
              <span className="size-1.5 rounded-full bg-success" /> {tx('Ready')}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-subtle">
        <span>{tx('builder')}</span>
        <span>{tx('dashboard')}</span>
        <span>{tx('logs')}</span>
        <span>{tx("your apps")}</span>
      </div>
    </div>
  )
}

function PullRequestMock() {
  const tx = useSiteText()
  return (
    <div className="rounded-md border border-border bg-background/70 p-4 text-[12.5px]">
      <div className="flex items-center gap-2 text-muted-foreground">
        <GitPullRequest className="size-3.5 text-success" />
        <span className="truncate">fix: cache agent details · #42</span>
      </div>
      <div className="mt-3 rounded-[4px] border border-border px-3 py-2.5">
        <div className="flex items-center gap-2 text-foreground">
          <OrbitLogo className="size-3.5 text-foreground" />
          <span className="font-medium">orbit</span>
          <span className="text-subtle">{tx('bot')}</span>
        </div>
        <div className="mt-2 flex items-center gap-1.5 text-muted-foreground">
          <Check className="size-3.5 text-success" /> {tx("Preview ready")}
        </div>
        <div className="mt-1 truncate font-mono text-[11.5px] text-signal-ink">storefront-git-fix-cache.apps.example.com</div>
      </div>
    </div>
  )
}

function DomainMock() {
  const tx = useSiteText()
  return (
    <div className="rounded-md border border-border bg-background/70 p-4 font-mono text-[12px]">
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <span className="text-subtle">{tx('type')}</span>
        <span className="text-foreground">CNAME</span>
        <span className="text-subtle">{tx('name')}</span>
        <span className="text-foreground">shop.example.com</span>
        <span className="text-subtle">{tx('value')}</span>
        <span className="truncate text-foreground">storefront.apps.example.com</span>
      </div>
      <div className="mt-3 flex items-center gap-1.5 border-t border-border pt-3 font-sans text-[12.5px] text-muted-foreground">
        <Check className="size-3.5 text-success" /> {tx("Certificate issued, production live")}
      </div>
    </div>
  )
}

export function StationsSection() {
  const tx = useSiteText()
  const STEPS: { step: string; title: string; body: string; mock: ReactNode }[] = [
    {
      step: '01',
      title: tx('Install Orbit on your VPS'),
      body: tx('Run the server installer with sudo. It sets up the router, build service and dashboard on your VPS.'),
      mock: <ServerMock />,
    },
    {
      step: '02',
      title: tx('Connect your GitHub repo'),
      body: tx('Connect the repository to build on push and share preview links on pull requests. You can also deploy from the CLI.'),
      mock: <PullRequestMock />,
    },
    {
      step: '03',
      title: tx('Point your domain at it'),
      body: tx('Point your application domain at the server. Orbit provisions TLS and gives you a production URL you can attach to a custom domain.'),
      mock: <DomainMock />,
    },
  ]

  return (
    <>
      <FrameSection>
        <SectionIntro
          eyebrow={tx("Moving over")}
          title={tx("Go live on your VPS in three steps.")}
          lead={tx("Start with an Ubuntu VPS, a domain you control, and the repository you already deploy.")}
        />
      </FrameSection>
      <FrameSection inner="p-0">
        <ol className="grid grid-cols-1 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li
              key={s.step}
              className={[
                'group flex flex-col px-5 py-10 transition-colors hover:bg-canvas sm:px-8',
                i < STEPS.length - 1 ? 'border-b border-border md:border-r md:border-b-0' : '',
              ].join(' ')}
            >
              <div className="font-mono text-[11.5px] font-medium tracking-[0.08em] text-signal-ink">{tx("STEP")} {s.step}</div>
              <h3 className="font-heading mt-3 text-xl leading-snug text-foreground">{s.title}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{s.body}</p>
              <div className="mt-8 flex-1" />
              <div className="transition-transform duration-300 group-hover:-translate-y-1">{s.mock}</div>
            </li>
          ))}
        </ol>
      </FrameSection>
    </>
  )
}
