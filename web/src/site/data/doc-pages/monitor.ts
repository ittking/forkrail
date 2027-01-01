import type { DocPage } from './types'

export const MONITOR_PAGES: DocPage[] = [
  {
    slug: 'logs-and-observability',
    category: 'Monitor',
    title: 'Logs and observability',
    nav: 'Logs and observability',
    seoTitle: 'Request logs, app output and observability',
    summary:
      'Search request logs and app output from the console or CLI. Monitor CPU, memory, disk and other resources on your VPS.',
    description:
      'Search orbit request logs and app output, follow them live, trace one request, and chart traffic, latency, cold starts, cache hits and external APIs.',
    sections: [
      {
        id: 'whats-kept',
        title: 'What’s kept',
        blocks: [
          {
            type: 'p',
            text: "The router records requests through the local log store on the VPS. Use a [drain](/docs/drains) if you need to send supported records to an external system.",
          },
          {
            type: 'table',
            headers: ['What', 'Details'],
            rows: [
              ['Requests', 'Host, deployment, method, path, query, status, timings (queued, first byte, total), bytes, client IP, user agent, location, and the rule that routed it. Query parameters named like `key`, `token` or `secret` are masked.'],
              ['Function runs', 'Environment, runtime, memory used against the memory size, duration against max duration, the route template (`/items/{item_id}`), and how it started: `warm`, `thaw` or `cold`.'],
              ['Your app’s output', 'stdout and stderr, tagged with the request they belong to.'],
              ['Outgoing requests', 'Each HTTP call your app makes while serving a request: host, path, status, duration and size. Timed for Python (requests, httpx, aiohttp, urllib, curl_cffi) and Node (fetch, `node:http`) without changing your code.'],
              ['Problems', 'Retries, crashes, timeouts, cut-off responses and upstream failures.'],
            ],
          },
          {
            type: 'p',
            text: 'Every response has an `x-orbit-request-id` header. Ask a user for it and you can find their exact request.',
          },
          { type: 'h3', id: 'output-limits', text: 'App output limits' },
          {
            type: 'p',
            text: 'Each request keeps up to 256 lines and 1 MB of output, and a line can be 256 KB, as on Vercel. There’s no limit per second, so a busy deployment keeps every request’s output. Output past a request’s limits, and lines printed outside any request (start-up, background threads), share 128 KB a second per deployment. What isn’t kept is counted, and the request panel says how much is missing.',
          },
        ],
      },
      {
        id: 'dashboard',
        title: 'In the dashboard',
        blocks: [
          {
            type: 'list',
            items: [
              '**Logs** (team or project): requests by default; switch to **All traffic** to include server functions and app output. Filter by status, type, method, domain, deployment, path or text, and open a request to see its timeline, function run, outgoing calls and output.',
              '**Observability**: charts for requests, functions (duration, memory, cold starts), middleware, cache hits and external APIs, over any time range.',
            ],
          },
        ],
      },
      {
        id: 'cli',
        title: 'From the CLI',
        blocks: [
          {
            type: 'code',
            language: 'bash',
            code: "orbit logs my-api --since 1h\norbit logs my-api --status 5xx --since 1d\norbit logs my-api --path /search -f\norbit logs my-api --request 1f3a9c0d2e4b5a6c\norbit logs my-api --app --level error --since 6h\norbit routers\nsudo orbit server doctor",
          },
          {
            type: 'table',
            headers: ['Option', 'Does', 'Default'],
            rows: [
              ['`--since`, `--until`', 'Time range: `30s`, `15m`, `2h`, `7d` or a UTC time', "Last hour for request logs"],
              ['`--status`', 'A class (`5xx`) or a code (`404`)', 'All'],
              ['`--path`, `--host`', 'Paths starting with, or one hostname', 'All'],
              ['`-n`, `--limit`', 'The newest N rows, at most 5,000', '100'],
              ['`-f`, `--follow`', 'Keep printing new rows', 'Off'],
              ['`--app`, `--level`, `--search`', 'Your app’s output, by level or text', 'Requests'],
            ],
          },
        ],
      },
      {
        id: 'location-headers',
        title: 'Location headers your app gets',
        blocks: [
          {
            type: 'p',
            text: 'The router looks up each visitor’s location and passes it on as Vercel does: `x-vercel-ip-country`, `x-vercel-ip-continent`, `x-vercel-ip-city`, `x-vercel-ip-latitude` and `x-vercel-ip-longitude`, plus `x-real-ip` and `x-forwarded-for`. Any the client sent are removed first.',
          },
          {
            type: 'p',
            text: 'Locations come from DB-IP’s free databases (CC BY 4.0), refreshed monthly. They have no region codes, time zones or postal codes, so `x-vercel-ip-country-region`, `-timezone` and `-postal-code` aren’t sent.',
          },
        ],
      },
      {
        id: "retention",
        title: "Log retention",
        blocks: [
          {
            type: 'p',
            text: "By default, the VPS log store retains up to 30 days and 5 GiB. Old data can disappear sooner as the disk limit is reached. Export records you need to keep longer.",
          },
        ],
      },
      {
        "id": "resources",
        "title": "VPS resource monitoring",
        "blocks": [
          {
            "type": "p",
            "text": "Open **Infrastructure** in the console to check CPU, memory, disk, uptime and load. Look at the disk breakdown and per-project request or transfer figures when diagnosing a busy server."
          },
          {
            "type": "p",
            "text": "Run `orbit routers` for a terminal overview. On the VPS, `sudo orbit server doctor` checks service health and gives next steps for issues it detects. See [Busy times and builds](/docs/server-busy) before changing resource limits."
          }
        ]
      },
    ],
  },
  {
    slug: 'web-analytics',
    category: 'Monitor',
    title: 'Web Analytics',
    seoTitle: 'Web Analytics: cookieless visitors and page views',
    summary:
      'View a project’s visitors, page views, bounce rate, pages, referrers, countries, devices and custom events without cookies. Orbit keeps the data on the VPS. Apps using `@vercel/analytics` can keep using it.',
    description:
      "Enable cookieless Orbit Web Analytics for visitors, page views, bounce rate and custom events. Analytics data stays on the VPS.",
    sections: [
      {
        id: 'turn-on',
        title: 'Turn it on',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Switch it on for the project',
                text: 'Open the project’s **Analytics** page and choose **Enable**, or use the CLI. It applies within seconds, with no redeploy.',
                code: 'orbit project my-site --analytics on      # off stops collecting; what was kept stays',
                language: 'bash',
              },
              {
                title: 'Add the script to your pages',
                text: 'Add the script tag to your HTML, or keep `@vercel/analytics` if your app already uses it. Then deploy.',
                code: '<script defer src="/_orbit/insights/script.js"></script>',
                language: 'text',
              },
              {
                title: 'Open a page',
                text: 'Visit your site. The Analytics page shows the view within a few seconds, and who’s online now (visitors in the last 3 minutes).',
              },
            ],
          },
          { type: 'h3', id: 'vercel-analytics', text: 'Apps that use @vercel/analytics' },
          {
            type: 'p',
            text: 'An app that already has `<Analytics />` from `@vercel/analytics` works as it is: the routers answer its script and beacons themselves, and nothing is sent to Vercel. Custom events with `track()` work too, in the browser and on the server.',
          },
          {
            type: 'code',
            language: 'ts',
            code: `import { track } from '@vercel/analytics'

track('signup', { plan: 'pro' })`,
          },
          {
            type: 'p',
            text: 'While analytics is off, the script is an empty one, so you can ship the tag before you turn it on. orbit’s own package, `@orbit/analytics`, is in the orbit source (`packages/analytics`) and isn’t on npm yet; until it is, use the script tag or `@vercel/analytics`.',
          },
        ],
      },
      {
        id: 'privacy',
        title: 'Privacy',
        blocks: [
          {
            type: 'list',
            items: [
              '**No cookies.** A visitor is a hash of their address, browser and the project under a random salt that changes every UTC day. The same person counts as a new visitor the next day, and neither the address nor the browser string is kept.',
              'Bots, headless browsers and scripts aren’t counted, nor are beacons from another project’s pages.',
              "Analytics data is stored on the VPS. Check retention and disk use as part of routine server maintenance.",
            ],
          },
          {
            type: 'p',
            text: 'Because no cookie or personal data is stored on the visitor’s device, many sites can run it without a consent banner. Check what your own rules require.',
          },
        ],
      },
    ],
  },
  {
    slug: 'notifications',
    category: 'Monitor',
    title: 'Webhooks, email and notifications',
    nav: 'Notifications and webhooks',
    seoTitle: 'Deployment webhooks, email and notifications',
    summary:
      "Receive deployment failures, certificate renewal failures and attack alerts in the console; configure SMTP for email and webhooks for supported events.",
    description:
      "Configure Orbit notification preferences, SMTP email and signed webhooks for deployment and operational events.",
    sections: [
      {
        id: 'events',
        title: 'Events',
        blocks: [
          {
            type: 'table',
            headers: ['Event', 'When'],
            rows: [
              ['`deployment.created`', 'A deployment starts.'],
              ['`deployment.succeeded`', 'A deployment is ready.'],
              ['`deployment.error`', 'A deployment failed.'],
              ['`deployment.canceled`', 'A deployment was canceled.'],
              ['`deployment.promoted`', 'Production moved to a deployment.'],
              ['`deployment.rollback`', 'Production rolled back to a deployment.'],
              ['`attack.detected`', 'The system mitigations are refusing an attack.'],
              ['`domain.certificate.renew.failed`', 'A custom domain’s certificate failed to renew.'],
            ],
          },
        ],
      },
      {
        id: 'webhooks',
        title: 'Webhooks',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add a webhook', text: 'Team **Settings → Webhooks** (owners): an HTTPS URL, the events it wants, and all projects or chosen ones. Up to 20 per install.' },
              { title: 'Keep the secret', text: 'It’s shown once, when the webhook is made. Use it to check signatures.' },
              { title: 'Send a test', text: '**Send test event** posts a `webhook.test` so you can check your endpoint.' },
            ],
          },
          {
            type: 'p',
            text: 'Each event is one POST with Vercel’s body shape: `{ "id", "type", "createdAt", "payload", "region" }`, where `payload` has the deployment, its links, its target and the project. Check the `x-orbit-signature` header, the hex HMAC-SHA1 of the raw body with your secret:',
          },
          {
            type: 'code',
            title: 'api/orbit-webhook.ts',
            language: 'ts',
            code: `import crypto from 'node:crypto'

export async function POST(request: Request) {
  const body = await request.text()
  const expected = crypto.createHmac('sha1', process.env.WEBHOOK_SECRET!).update(body).digest('hex')
  const given = request.headers.get('x-orbit-signature') ?? ''
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return new Response('bad signature', { status: 401 })
  }
  const event = JSON.parse(body)
  console.log(event.type, event.payload.deployment?.url)
  return new Response('ok')
}`,
          },
          {
            type: 'list',
            items: [
              'An answer other than 2xx within 30 seconds is retried after 1, 5 and 15 minutes, then 1, 2, 4, 8 and 12 hours, for up to a day. Each try is listed with the webhook for 30 days.',
              '`x-orbit-event` names the event and `x-orbit-delivery` the try.',
              'Webhooks reach public addresses only, and redirects aren’t followed.',
            ],
          },
        ],
      },
      {
        id: 'email',
        title: 'Email',
        blocks: [
          {
            type: 'p',
            text: 'Email is off until an owner sets it up under team **Settings → Email**. It goes through your own provider; orbit sends nothing itself.',
          },
          {
            type: 'table',
            headers: ['Provider', 'Setup'],
            rows: [
              ['SMTP', "Enter the SMTP host, port 587 (STARTTLS) or 465 (TLS), username and password. Make sure the VPS can reach the provider’s port."],
            ],
          },
          {
            type: 'p',
            text: "Use **Send test email** to verify that the VPS can send through your SMTP provider.",
          },
        ],
      },
      {
        id: 'bell',
        title: 'The bell, and who hears what',
        blocks: [
          {
            type: 'list',
            items: [
              'A **failed deployment** goes to whoever made it, if they’re a member (the GitHub user who pushed or who pressed the button), else to the owners.',
              "Owners receive **certificate renewal failures**, **attack alerts** and server health notices such as failed backups.",
              'Each person chooses, under **My notifications**, which kinds reach their bell and their email, and confirms their email address there.',
              'Notifications are kept for a year.',
            ],
          },
        ],
      },
    ],
  },
]
