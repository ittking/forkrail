import { useSiteText } from '#/site/localize'
import { Plus } from 'lucide-react'
import { SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'

/** Straight answers to what people ask before moving, including what is not there yet. */

export function FaqSection() {
  const tx = useSiteText()
  const QUESTIONS = [
    {
      q: tx('Does it run Next.js?'),
      a: tx('Yes. Next.js 13.5 to 16 builds and runs with its cache, image optimization, middleware and partial prerendering, with nothing added to next.config.'),
    },
    {
      q: tx('Where do apps run?'),
      a: tx('Apps run in isolated processes on your VPS. The Orbit router handles incoming requests and serves static files directly.'),
    },
    {
      q: tx('WebSockets?'),
      a: tx('Yes. Functions accept WebSocket connections as they do on Vercel, so apps that use ws, Socket.IO, Hono or upgradeWebSocket() run unchanged. Each socket stays open up to the function’s maxDuration, then the client reconnects.'),
    },
    {
      q: tx('Databases, key-value and file storage?'),
      a: tx('Use persistent volumes for files and connect your apps to reachable databases such as PostgreSQL or Redis.'),
    },
    {
      q: tx('What kind of VPS do I need?'),
      a: tx('Use an Ubuntu 24.04 x86_64 VPS with sudo access. Check the installation guide for networking and size the server for the apps and builds you plan to run.'),
    },
    {
      q: tx('Can my team sign in with something other than GitHub?'),
      a: tx('A server owner can create a one-time sign-in link from the CLI. Connect GitHub if your team wants to sign in with GitHub accounts.'),
    },
    {
      q: tx('Who operates the server?'),
      a: tx('You operate the VPS and control its data, backups, DNS and capacity. Orbit supplies the deployment tools, router and dashboard.'),
    },
    {
      q: tx('How do I move an existing project?'),
      a: tx('Connect the repository and deploy. orbit reads your vercel.json and framework settings as they are. Check the preview, then point your domain.'),
    },
  ]

  return (
    <>
      <FrameSection>
        <SectionIntro
          eyebrow={tx("What about…")}
          title={tx("Before you move, the honest answers.")}
          lead={tx("What to prepare and how your apps run once Orbit is installed.")}
        />
      </FrameSection>
      <FrameSection inner="p-0">
        <div className="grid grid-cols-1 lg:grid-cols-2">
          {QUESTIONS.map((item) => (
            <details
              key={item.q}
              className="group -mr-px -mb-px border-r border-b border-border px-5 open:bg-canvas sm:px-8 [&_summary::-webkit-details-marker]:hidden"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[15.5px] font-medium text-foreground">
                {item.q}
                <Plus className="size-4 shrink-0 text-subtle transition-transform duration-200 group-open:rotate-45" />
              </summary>
              <p className="-mt-1 pb-6 text-[15px] leading-relaxed text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </FrameSection>
    </>
  )
}
