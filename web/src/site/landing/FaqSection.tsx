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
      q: tx('Edge functions and edge regions?'),
      a: tx('Not yet. Apps run as AWS Lambda functions behind a forkrail router in the regions you choose. Routers closer to your users are next on the plan.'),
    },
    {
      q: tx('WebSockets?'),
      a: tx('Yes. Functions accept WebSocket connections as they do on Vercel, so apps that use ws, Socket.IO, Hono or upgradeWebSocket() run unchanged. Each socket stays open up to the function’s maxDuration, then the client reconnects.'),
    },
    {
      q: tx('Databases, key-value and file storage?'),
      a: tx('forkrail does not resell storage. Use any AWS service in the same account, such as RDS, DynamoDB, S3 or ElastiCache, and your apps reach it inside your account.'),
    },
    {
      q: tx('What does running forkrail itself cost?'),
      a: tx('The software is free. The parts that are always on (the router, the logs database and the encryption keys) cost about $1.80 a day on AWS, around $55 a month, for an install in one region. Everything else is usage at AWS prices.'),
    },
    {
      q: tx('Can my team sign in with something other than GitHub?'),
      a: tx('Not yet. Teams sign in with GitHub today, with no limit on members. Other sign-in methods come later.'),
    },
    {
      q: tx('What happens to my apps if forkrail goes away?'),
      a: tx('Nothing. Your functions, routers, data and logs all live in your AWS account, and nothing depends on a server of ours.'),
    },
    {
      q: tx('How do I move an existing project?'),
      a: tx('Connect the repository and deploy. forkrail reads your vercel.json and framework settings as they are. Check the preview, then point your domain.'),
    },
  ]

  return (
    <>
      <FrameSection>
        <SectionIntro
          eyebrow={tx("What about…")}
          title={tx("Before you move, the honest answers.")}
          lead={tx("What works today, what does not yet, and what it costs to run.")}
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
