/*
 * The pages about forkrail on a server of one's own, without AWS (src/site/data/docs.ts). They say
 * what docs/server.md in the platform's repository says, which also has the rarer settings: a change
 * to one belongs in the other. The numbers are the installer's, the router's and the store's
 * (deploy/server, crates/router, crates/server there).
 */

import type { DocPage } from './types'

const CATEGORY: DocPage['category'] = 'On your own server'

export const SERVER_PAGES: DocPage[] = [
  {
    slug: 'server',
    category: CATEGORY,
    title: 'forkrail on your own server',
    nav: 'Install on a server',
    seoTitle: 'Self-host forkrail on a VPS, without AWS or Docker',
    summary:
      'One Linux server is enough. One command puts the router, the builds, the dashboard and the logs on it, and your apps run in locked boxes of their own. No AWS account and no Docker.',
    description: 'Install forkrail on one Linux server with one command: what it needs, with or without a domain, signing in, connecting GitHub, and the commands of every day.',
    badge: 'Beta',
    sections: [
      {
        id: 'install',
        title: 'Install',
        blocks: [
          { type: 'p', text: 'Run this on the server:' },
          { type: 'code', language: 'bash', code: 'curl -fsSL https://forkrail.com/server | sudo sh' },
          { type: 'p', text: 'Or, with the CLI or the Mac app on your computer:' },
          { type: 'code', language: 'bash', code: 'forkrail install' },
          {
            type: 'p',
            text: 'A page opens. Pick **Your own server** and give its address. It signs in as your own `ssh` does, with your keys, and asks for a password when the server wants one (it isn’t saved). In the terminal alone, `forkrail install root@203.0.113.7` does the same.',
          },
          { type: 'p', text: 'Every way looks at the server first and changes nothing until every check passes. The install takes about 2 minutes and ends with a link that signs you in to the dashboard.' },
          {
            type: 'table',
            headers: ['What it needs', ''],
            rows: [
              ['System', 'Ubuntu 24.04 or newer, or Debian 12 or newer, on Intel, AMD or ARM (64 bits)'],
              ['Memory', '1 GB for a few small apps, 2 GB to build larger ones such as Next.js. forkrail itself takes about 50 MB'],
              ['Disk', '5 GB free, better 10'],
              ['Open ports', '80, 443, 4747 and 4748. With a domain also 53, without one also 5001-5999 and 20000-29999'],
            ],
          },
        ],
      },
      {
        id: 'dashboard',
        title: 'Sign in',
        blocks: [
          { type: 'p', text: 'The dashboard is at `https://ADDRESS:4747`, and stays there when the server gets a domain.' },
          {
            type: 'list',
            items: [
              '**No account anywhere.** `sudo forkrail sign-in` prints a link that works once, for 15 minutes. In the dashboard you then set a name and a password, or add your GitHub account. The same command lets you back in if you lose both.',
              '**Your team.** Settings, Members gives each person a link of their own.',
              '**GitHub.** Settings, Git connects it in a few clicks. The server makes a GitHub App of its own, and its key never leaves the server. After that every push is built and other branches get previews.',
            ],
          },
        ],
      },
      {
        id: 'addresses',
        title: 'With or without a domain',
        blocks: [
          {
            type: 'p',
            text: 'Without a domain each app has a port of the server’s address: production from 5001, previews from 20000. They are always HTTPS, with a certificate from Let’s Encrypt for the bare address.',
          },
          { type: 'p', text: 'With a domain, apps get names under it, and one certificate covers them all. Three records at any DNS provider do it:' },
          {
            type: 'table',
            headers: ['Name', 'Type', 'Value'],
            rows: [
              ['`apps.example.com`', 'A', 'the server’s address'],
              ['`*.apps.example.com`', 'A', 'the server’s address'],
              ['`_acme-challenge.apps.example.com`', 'NS', '`apps.example.com`'],
            ],
          },
          { type: 'code', language: 'bash', code: 'forkrail install root@203.0.113.7 --domain apps.example.com' },
          {
            type: 'p',
            text: 'The third record lets the server prove to Let’s Encrypt that the names are its own. You can also add the domain later, in the dashboard. Apps that are there already move to their new names at once.',
          },
          {
            type: 'callout',
            tone: 'note',
            title: 'A server at home or in the office',
            body: 'Let’s Encrypt can’t reach a private network, so the server makes its own certificate there. A browser warns about it once. Apps and builds on the server take it as it is.',
          },
        ],
      },
      {
        id: 'every-day',
        title: 'Every day',
        blocks: [
          { type: 'p', text: 'As root on the server, `forkrail` works without signing in. From your computer, `forkrail login https://ADDRESS:4747` once is enough.' },
          {
            type: 'code',
            language: 'bash',
            code: 'cd my-app && forkrail --prod     # build and deploy\nforkrail logs my-app --follow\nforkrail rollback my-app\nforkrail routers                 # the server’s processor, memory and disk',
          },
          {
            type: 'list',
            items: [
              '**Frameworks**, and what `vercel.json` says, work as they do on AWS: see [Frameworks](/docs/frameworks) and [Languages](/docs/languages).',
              '**Builds** take at most half of the memory and only the processor time that apps leave. [How many run at once](/docs/server-busy#builds) goes by the server’s size.',
              '**Apps nobody visits** go to sleep and their memory is moved to swap. The next visitor wakes them in a fraction of a second.',
              '**A start** may take 45 seconds, and the first visitor waits for it. An app that can’t start says why in its log: `forkrail logs my-app --app`.',
              '**Logs** are kept for 30 days, and never take more than 5 GB.',
            ],
          },
        ],
      },
      {
        id: 'or-aws',
        title: 'A server or AWS?',
        blocks: [
          {
            type: 'p',
            text: 'It’s the same forkrail, with the same CLI and dashboard. What differs is what carries your apps.',
          },
          {
            type: 'table',
            headers: ['', 'On your server', 'In your AWS account'],
            rows: [
              ['Costs', 'The server’s price, whatever it does', 'A few fixed parts, then what is used. See [Pricing and costs](/docs/pricing)'],
              ['Many visitors at once', 'As many as the server has time for, then a line, or [another address](/docs/server-busy#overflow)', 'Lambda starts more workers'],
              ['If a machine fails', 'Apps are down until it’s back, or until you [bring back a backup](/docs/server-care#backups)', 'AWS replaces it'],
              ['Files, databases', 'On the server: [disks and Postgres](/docs/server-data)', 'S3, and databases at Neon, Supabase and others'],
              ['Regions', 'Where the server is', 'Any region of AWS'],
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'server-data',
    category: CATEGORY,
    title: 'Databases, disks and programs that always run',
    nav: 'Databases and disks',
    seoTitle: 'Postgres, disks and background workers on your server',
    summary: 'A server has things a serverless platform doesn’t: a Postgres next to your apps, a folder that stays, and programs that never stop.',
    description: 'On your own server forkrail has a built-in Postgres with pgvector, a disk per project for SQLite and uploads, and always-on programs set in vercel.json.',
    sections: [
      {
        id: 'postgres',
        title: 'Postgres on the server',
        blocks: [
          { type: 'code', language: 'bash', code: 'forkrail db create postgres shop     # on this server\nforkrail db connect shop my-app      # sets DATABASE_URL and the like' },
          { type: 'p', text: 'Or in the dashboard: Storage, Create, This server. Redeploy the app to use it.' },
          {
            type: 'list',
            items: [
              'It’s Postgres 18 with pgvector (`CREATE EXTENSION vector`). It’s fetched with the first database, and takes about 30 MB of memory while nobody asks it anything.',
              'Each database has a user of its own that can’t open the others.',
              'The variables have the names Neon’s have on Vercel (`DATABASE_URL`, `POSTGRES_URL`, `PGHOST`), so code that reads those runs as it is.',
              'Only apps, always-on programs and builds on the server reach it, never the internet. From your computer, go through SSH: `ssh -N -L 5432:198.18.0.1:9006 root@203.0.113.7`.',
              'The nightly [backup](/docs/server-care#backups) has it.',
            ],
          },
          { type: 'p', text: 'A Postgres the server has already isn’t touched. Databases at Neon, Supabase, Prisma, Upstash and Turso work as they do [everywhere](/docs/storage).' },
        ],
      },
      {
        id: 'disks',
        title: 'Files that stay',
        blocks: [
          { type: 'p', text: 'What an app writes into its own folders or `/tmp` is gone with its next start, as on Vercel. For SQLite, uploads or anything else in files, give its project a disk:' },
          { type: 'code', language: 'bash', code: 'forkrail project my-app --disk 10     # 10 GB, at /data in the app' },
          {
            type: 'list',
            items: [
              'The folder is `/data`, and the variable `FORKRAIL_DISK` says so. It stays across deploys, rollbacks and restarts.',
              'The size is the most it can hold. Only what’s written takes room, and it can be made larger at any time, never smaller.',
              'When less than a tenth is left, the owners get a notification and an email. The project’s page then has a button that makes the disk larger: the app starts again within seconds, and its files stay.',
              'When the server’s own disk has no room for that, keep fewer old versions of your projects, or give the server a larger disk at your provider and restart it.',
              'Previews don’t touch production’s disk: they share another, of 2 GB at most.',
              'The nightly backup has SQLite databases as they were at one moment, even while the app writes.',
            ],
          },
        ],
      },
      {
        id: 'daemons',
        title: 'Programs that always run',
        blocks: [
          { type: 'p', text: 'A queue’s worker, a bot, a consumer of a stream: name it under `daemons` in `vercel.json`, beside an app or in a project of its own.' },
          {
            type: 'code',
            language: 'json',
            title: 'vercel.json',
            code: '{\n  "daemons": {\n    "worker": { "command": ["node", "worker.js"] },\n    "mailer": {\n      "command": ["python", "-m", "celery", "-A", "tasks", "worker"],\n      "root": "jobs",\n      "instances": 2,\n      "resources": { "requests": { "memory": "512Mi" } }\n    }\n  }\n}',
          },
          {
            type: 'list',
            items: [
              'A program runs in the project as its build left it, with the project’s env vars and its Node.js or Python.',
              'Only production runs them, always the deployment that’s production. A deploy or a rollback starts its own and ends those of the one before, with a SIGTERM first.',
              'One that ends is started again, after 1 second, then 2, 4, 8 and so on up to a minute.',
              '`forkrail logs my-app --program worker` shows what it prints.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'server-busy',
    category: CATEGORY,
    title: 'Busy times and builds',
    seoTitle: 'Busy times: priority, a line, and a second address',
    summary: 'What happens when an app has more visitors than the server has time for, which app goes first, how to send the extra ones to another address, and how many builds run at once.',
    description: 'How a server running forkrail deals with load: copies, a line, priority per project, another address for extra visitors, and builds at once or on GitHub.',
    sections: [
      {
        id: 'line',
        title: 'More visitors than the server can take',
        blocks: [
          {
            type: 'p',
            text: 'An app first gets more copies, one for each processor at most. When all of them are full, the rest wait in line, first come first served, so the ones being answered stay fast. Someone whose turn doesn’t come within 10 seconds sees that the site is busy, and you get a notification.',
          },
          {
            type: 'code',
            language: 'bash',
            code: 'forkrail project shop --priority high   # before other apps\nforkrail project blog --priority low    # after them\nforkrail project shop --wait 20         # up to 20 seconds in line',
          },
          { type: 'p', text: 'With `--wait 0` nobody stands in line. Previews always come last. All of this applies within seconds, without a redeploy, and is also in the project’s Settings under Resources.' },
        ],
      },
      {
        id: 'overflow',
        title: 'Another address for the extra visitors',
        blocks: [
          { type: 'p', text: 'If the same app also runs somewhere else, the visitors it has no time for can go there instead of standing in line. That can be any host: a second server, Vercel, Netlify. Say its address once, here or in the project’s Settings under Resources:' },
          {
            type: 'code',
            language: 'bash',
            code: 'forkrail project shop --overflow https://shop.example.com\nforkrail project shop --overflow off',
          },
          {
            type: 'list',
            items: [
              'You deploy the app there and keep it up to date. It reaches the database by itself, and needs the same environment variables, above all the secret that sign-ins are signed with.',
              'Visitors stay at your site’s own address. The server sends their request on and passes the answer back.',
              'The other host sees your server as the visitor, so let the server’s address through its firewall, bot protection and limits per address. Let both through if it has two: a server with an IPv6 address uses that one first.',
              'If it doesn’t answer, visitors wait in line on the server as before, and you get a notification.',
              'WebSockets, scheduled runs, queues and previews stay on the server. Files on its disk aren’t at the other address.',
            ],
          },
        ],
      },
      {
        id: 'builds',
        title: 'Builds at once',
        blocks: [
          { type: 'p', text: 'How many builds run at the same time goes by the server: one with 2 processors and 4 GB of memory, two with 4 and 8 GB, eight with 16 and 32 GB. Another one starts only while your apps leave the memory for it. The others wait in line and start as soon as there’s room.' },
          {
            type: 'code',
            language: 'bash',
            code: 'forkrail server builds                 # what runs and what waits\nforkrail server builds --at-once 3     # your own number\nforkrail server builds --at-once auto  # by the server’s size again',
          },
          { type: 'p', text: 'The number is also in the dashboard under Settings, Deployments.' },
        ],
      },
      {
        id: 'github',
        title: 'Build on GitHub’s machines',
        blocks: [
          { type: 'p', text: 'A small server can leave its builds to GitHub, so its processor and memory only run the apps. Turn it on in the project’s Settings under Git, and add the workflow it shows to the repository.' },
          {
            type: 'list',
            items: [
              'Each push starts a run at GitHub, which takes that push’s build from the server and gives back what it made. The log is in the dashboard as always.',
              'The workflow holds no secret. GitHub signs whose repository, branch and commit a run is, and the server gives it the builds of exactly those.',
              'What GitHub hasn’t started within 3 minutes the server builds itself.',
              'GitHub counts the minutes: its own prices apply to private repositories.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'server-care',
    category: CATEGORY,
    title: 'Backups, upgrades and moving',
    seoTitle: 'Back up, upgrade and move your forkrail server',
    summary: 'Encrypted backups every night, upgrades that undo themselves, a move to another server while your apps run, and one command that says if all is well.',
    description: 'Look after a server running forkrail: nightly encrypted backups to any S3 storage, restoring, signed upgrades with a way back, moving, and the doctor command.',
    sections: [
      {
        id: 'backups',
        title: 'Backups',
        blocks: [
          { type: 'p', text: 'Any storage that speaks S3 will do: Cloudflare R2, Backblaze B2, Hetzner, Amazon, or a MinIO of your own. Make a bucket and a key for it, then on the server:' },
          {
            type: 'code',
            language: 'bash',
            code: 'sudo forkrail server backup --to my-bucket \\\n  --endpoint https://ACCOUNT.r2.cloudflarestorage.com\nsudo forkrail server backup           # another one, now\nsudo forkrail server backup --list    # which there are',
          },
          {
            type: 'list',
            items: [
              '**One is made each night** while the apps go on. Those of the last seven days are kept, and one a week for the four weeks before. Once a week the newest is fetched and opened, as a test.',
              '**In it** are projects with every version you could go back to, settings, secrets, domains, Files, Edge Config, queues, disks, Postgres, and who may sign in. Logs aren’t.',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Keep the recovery key',
            body: 'It’s shown once, when you say where backups go. Everything is encrypted with it before it leaves the server, so without it nobody can read the backups, you included. Keep it somewhere other than the server.',
          },
          { type: 'h3', id: 'restore', text: 'Bring it back' },
          {
            type: 'code',
            language: 'bash',
            code: 'curl -fsSL https://forkrail.com/server | sudo sh\nsudo forkrail server restore --from my-bucket \\\n  --endpoint https://ACCOUNT.r2.cloudflarestorage.com',
          },
          { type: 'p', text: 'Run it on a new server. Nothing changes until all of the backup is there and checked. Then point your domain’s DNS to the new address.' },
        ],
      },
      {
        id: 'upgrade',
        title: 'Upgrade',
        blocks: [
          { type: 'code', language: 'bash', code: 'sudo forkrail upgrade          # the newest release\nsudo forkrail upgrade --back   # the release from before it' },
          {
            type: 'list',
            items: [
              'Apps and settings stay. An owner can do both in the dashboard: Settings, Updates.',
              'Only a release that carries forkrail’s signature is taken.',
              'Visitors aren’t turned away: Linux keeps their connections waiting while the router changes, for about a second.',
              'A release that can’t be set up or doesn’t start is undone by itself.',
              'It needs 2 GB of free disk.',
            ],
          },
        ],
      },
      {
        id: 'move',
        title: 'Move to another server',
        blocks: [
          { type: 'p', text: 'On the server you leave, as root, with a new one that your SSH reaches from there:' },
          { type: 'code', language: 'bash', code: 'ssh -A root@203.0.113.7    # -A lends it your keys\nforkrail server move root@203.0.113.8' },
          {
            type: 'p',
            text: 'It installs forkrail on the new server if it isn’t there and copies everything while your apps run. Visitors then wait for some seconds while the last changes are copied, and go to the new server once it answers as the old one did. If anything goes wrong on the way, the old server goes on as it was.',
          },
          {
            type: 'list',
            items: [
              'Until you change DNS, the old server passes on whoever still comes to it, for 30 days at most.',
              '`forkrail server move --undo` starts the apps on the old server again, as they were when they moved.',
              'Both servers need the same type of processor.',
            ],
          },
        ],
      },
      {
        id: 'doctor',
        title: 'Is all well?',
        blocks: [
          { type: 'code', language: 'bash', code: 'sudo forkrail server doctor' },
          {
            type: 'p',
            text: 'It looks at the services, memory, disk, certificates, backups, Postgres and what keeps a server safe, and says what to do about each thing it finds. The dashboard shows the same under Usage. The server also tells its owners by itself when its disk or an app’s own fills up, or a backup fails.',
          },
        ],
      },
      {
        id: 'uninstall',
        title: 'Uninstall',
        blocks: [
          { type: 'code', language: 'bash', code: 'sudo forkrail uninstall' },
          { type: 'p', text: 'Everything of forkrail’s goes, apps and their data with it, once you’ve typed the server’s name. What else runs on the server stays as it is.' },
        ],
      },
    ],
  },
  {
    slug: 'server-security',
    category: CATEGORY,
    title: 'Security on a server',
    nav: 'Security',
    seoTitle: 'How forkrail keeps a server and its apps safe',
    summary: 'How apps are kept apart, what runs as root, where secrets are, and what’s left to you.',
    description: 'What forkrail does to keep a server safe: locked boxes for apps and builds, one small root helper, sealed secrets, signed upgrades, and what you should do.',
    sections: [
      {
        id: 'boxes',
        title: 'Apps are kept apart',
        blocks: [
          {
            type: 'p',
            text: 'Each app runs in a box: a systemd service with a user, files, network and limits of its own. It can’t see other apps, their files or processes, the server’s private network, the cloud’s metadata address or forkrail’s own ports. Builds run in boxes like that too, with the build’s own env vars and nobody else’s.',
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'For apps you trust',
            body: 'All boxes share the server’s one Linux kernel, as containers do. That’s right for your own and your team’s apps. Code from people you don’t know belongs on a server of its own.',
          },
        ],
      },
      {
        id: 'parts',
        title: 'Little runs as root',
        blocks: [
          {
            type: 'p',
            text: 'Only a small helper does, and it knows a short list of jobs. The router, which faces the internet, the store and the dashboard are ordinary users, and each has a key that lets it do its own work alone.',
          },
          { type: 'p', text: 'Env vars and tokens are encrypted in the store, with a key of the server’s own that only the store can read. Backups are encrypted before they leave.' },
        ],
      },
      {
        id: 'visitors',
        title: 'Visitors can’t use the server up',
        blocks: [
          {
            type: 'p',
            text: 'One address may have 256 connections open at a time, and a connection that never asks for anything ends after 20 seconds. The [firewall](/docs/firewall) in each project’s settings can do much more: rules, rate limits, challenges.',
          },
        ],
      },
      {
        id: 'yours',
        title: 'What’s left to you',
        blocks: [
          {
            type: 'list',
            items: [
              'Let the system update itself (`apt install unattended-upgrades`), and restart the server when a new kernel asks for it. Apps are back within a minute.',
              'Sign in to the server with SSH keys, not a password.',
              'If you move SSH to another port, take one outside 5001-5999 and 20000-29999, such as 2222: without a domain, those are the apps’.',
              'Give people on your team their own sign-in, and take it away when they leave.',
              'Let in only the ports forkrail needs: 80, 443, 53, 4747 and 4748, and 5001-5999 and 20000-29999 while you have no domain.',
            ],
          },
          { type: 'p', text: '`forkrail server doctor` looks at most of this. Found a hole? [Tell us privately](https://github.com/forkrail/forkrail/security).' },
        ],
      },
    ],
  },
]
