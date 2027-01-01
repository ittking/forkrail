/*
 * The page about Storage, at /docs/storage, after Queues and workflows
 * (src/site/data/docs.ts): Files for `@vercel/blob`, Edge Config for
 * `@vercel/edge-config`, and databases in your own account at a provider. The
 * numbers are the router's and the CLI's (orbit crates/common/src/files.rs and
 * edge_config.rs, crates/router/src/files_api.rs, crates/cli/src/databases.rs).
 */

import type { DocPage } from './types'

export const STORAGE_PAGE: DocPage = {
  slug: 'storage',
  category: 'Functions',
  title: 'Storage: Files, Edge Config and databases',
  nav: 'Storage',
  seoTitle: 'Storage: @vercel/blob, Edge Config and databases',
  summary: 'Keep an app’s files on your own S3, read settings from memory, and connect Postgres, Redis or SQLite. Apps that use @vercel/blob or @vercel/edge-config run unchanged.',
  description: 'How storage works on orbit: file stores for @vercel/blob, Edge Config for feature flags, and databases at Neon, Supabase, Prisma, Upstash or Turso.',
  sections: [
    {
      id: 'how-it-works',
      title: 'How it works',
      blocks: [
        {
          type: 'p',
          text: 'Make a store on the dashboard’s **Storage** page, then connect it to the projects that use it. Connecting writes the env vars your code reads. Redeploy the project for the running app to get them.',
        },
        {
          type: 'table',
          headers: ['Store', 'What it’s for', 'Package'],
          rows: [
            ['**Files**', 'Images, uploads and any other files, on your own S3', '`@vercel/blob`'],
            ['**Edge Config**', 'Feature flags and settings that functions read on every request', '`@vercel/edge-config`'],
            ['**Databases**', 'Postgres, Redis and SQLite, in your own account at a provider', 'Any client'],
          ],
        },
        {
          type: 'p',
          text: 'Everyone on the team can look at a store. Members and owners make, change, connect and delete them.',
        },
      ],
    },
    {
      id: 'files',
      title: 'Files',
      blocks: [
        {
          type: 'p',
          text: 'A Files store is public or private. Anyone with a file’s URL can read it from a public store. A private one needs the store’s token or a presigned URL. Files are served from `storage.<your domain>`. Connecting a project sets `BLOB_READ_WRITE_TOKEN`.',
        },
        {
          type: 'code',
          language: 'bash',
          code: 'orbit files create uploads   # or --private\norbit files connect uploads my-app',
        },
        {
          type: 'code',
          language: 'ts',
          code: "import { put } from '@vercel/blob'\n\nconst { url } = await put('avatars/ada.png', file, { access: 'public' })",
        },
        {
          type: 'list',
          items: [
            'Client uploads, multipart uploads, presigned URLs, `ttlDays` and `optimizeImage` work as they do on Vercel.',
            'One request takes up to 5 GB. Put bigger files with `multipart: true`.',
            'HTML files are served as downloads, and types that can hold script, such as SVG, in a sandbox, so a file can’t act as a page of your domain.',
            'For a second store in one project, connect it with a prefix: `--prefix AVATARS` sets `AVATARS_READ_WRITE_TOKEN`, which you pass to the SDK as `token`.',
            'A project named `storage`, or a custom domain at `storage.<your domain>`, has to go before you can make the first store.',
          ],
        },
        {
          type: 'p',
          text: 'With a token from Vercel’s dashboard in `BLOB_READ_WRITE_TOKEN`, and no store connected here, an app keeps using its store on Vercel.',
        },
      ],
    },
    {
      id: 'edge-config',
      title: 'Edge Config',
      blocks: [
        {
          type: 'p',
          text: 'An Edge Config is a small set of JSON values. Each Node function keeps a copy, so a read is a lookup in memory. A change reaches functions within seconds, with no redeploy. Connecting a project sets `EDGE_CONFIG`.',
        },
        {
          type: 'code',
          language: 'bash',
          code: 'orbit edge-config create flags --file flags.json\norbit edge-config connect flags my-app\norbit edge-config set flags checkout true\norbit edge-config versions flags',
        },
        {
          type: 'code',
          language: 'ts',
          code: "import { get } from '@vercel/edge-config'\n\nconst checkout = await get('checkout')",
        },
        {
          type: 'list',
          items: [
            'A store holds up to 10,000 items and 1 MB. A project’s functions can read 3 stores.',
            'Older versions are kept: `orbit edge-config restore flags VERSION` goes back to one.',
            'Python and other languages, builds and your own computer read it over HTTPS with its connection string: `orbit edge-config token flags`.',
            'Scripts written for Vercel’s Edge Config API work at `https://dashboard.<your domain>/api/v1/edge-config` with a orbit token.',
          ],
        },
      ],
    },
    {
      id: 'databases',
      title: 'Databases',
      blocks: [
        {
          type: 'p',
          text: 'orbit makes the database in your own account at the provider, which runs it and bills you. Link the account once, in **Settings → Integrations** or from a terminal.',
        },
        {
          type: 'table',
          headers: ['Kind', 'Providers'],
          rows: [
            ['Postgres', 'Neon, Supabase, Prisma Postgres'],
            ['Redis', 'Upstash'],
            ['SQLite', 'Turso'],
            ['Any Postgres or Redis you already run', 'Add it by its connection string'],
          ],
        },
        {
          type: 'code',
          language: 'bash',
          code: '# neon-key.txt: an API key made at Neon\norbit db link neon < neon-key.txt\norbit db create postgres shop --partner neon\norbit db connect shop my-app\n\n# One you already run, by its connection string\norbit db create redis cache --url < url.txt',
        },
        {
          type: 'list',
          items: [
            'A database is made near the install’s region. `--near fra1` picks another.',
            'A project gets the names Vercel’s integrations write, such as `DATABASE_URL`, `POSTGRES_URL` or `KV_REST_API_URL`. One added by its connection string sets only `DATABASE_URL` or `REDIS_URL`.',
            'For a second database in one project, connect it with a prefix: `--prefix REPORTS` sets `REPORTS_DATABASE_URL`.',
            'Provider keys are kept encrypted in your AWS account and are never shown again.',
            'Removing a database here leaves it at its provider, unless you ask to delete it there too.',
          ],
        },
      ],
    },
    {
      id: 'costs',
      title: 'What it costs',
      blocks: [
        {
          type: 'p',
          text: 'Files cost what S3 charges for storage and requests, and data out like any other answer. They count toward the install’s budget: when it’s reached, stores pause with the apps. Edge Config costs next to nothing. Databases are billed by their provider, and orbit adds nothing.',
        },
      ],
    },
  ],
}
