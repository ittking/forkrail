import { useSiteContent, useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { FrameworkMark } from '#/site/brand'
import { SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'

export function FrameworksSection() {
  const tx = useSiteText()
  const { FRAMEWORK_GUIDES } = useSiteContent()

  return (
    <>
      <FrameSection id="stack">
        <SectionIntro
          eyebrow={tx("Framework support")}
          title={tx("Bring your framework to Orbit.")}
          lead={
            <>
              {tx("orbit reads")} <code className="font-mono text-[0.92em] text-foreground">vercel.json</code> {tx("and supports familiar framework adapters. Check the guide for your stack before deploying to the VPS.")}
            </>
          }
        />
      </FrameSection>
      <FrameSection inner="p-0">
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {FRAMEWORK_GUIDES.map((item) => (
            <li key={item.slug} className="-mr-px -mb-px border-r border-b border-border">
              <Link
                to={`/frameworks/${item.slug}`}
                className="group relative flex h-full min-h-[132px] flex-col justify-between px-5 py-5 transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              >
                <div className="flex items-center justify-between gap-2">
                  <FrameworkMark framework={item.slug} className="size-6 transition-transform duration-200 group-hover:-translate-y-0.5" />
                  <div className="flex items-center gap-1.5">
                    {item.beta && <span className="font-mono text-[10.5px] text-warning">{tx('beta')}</span>}
                    <ArrowUpRight className="size-3.5 text-subtle opacity-45 transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-signal-ink group-hover:opacity-100" />
                  </div>
                </div>
                <div>
                  <div className="text-[14.5px] font-medium text-foreground transition-colors group-hover:text-signal-ink">
                    {item.name}
                  </div>
                  <div className="mt-1 line-clamp-2 font-mono text-[11px] leading-snug text-subtle transition-colors group-hover:text-muted-foreground">
                    {item.shortNote}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        <div className="px-5 py-5 sm:px-10">
          <Link
            to="/frameworks"
            className="group inline-flex items-center gap-1.5 text-sm font-medium text-signal-ink transition-opacity hover:opacity-80"
          >
            {tx("All frameworks and guides")}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </FrameSection>
    </>
  )
}
