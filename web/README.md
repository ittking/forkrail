<p align="center">
  <a href="https://orbit.oopc.cc">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="brand/orbit-logo-white.svg">
      <img src="brand/orbit-logo-black.svg" alt="orbit" width="72" height="72">
    </picture>
  </a>
</p>

<h1 align="center">Orbit dashboard</h1>

<p align="center">
  Manage your apps, team and resources on your own VPS with <a href="https://github.com/ittking/orbit">Orbit</a>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-18181b?style=flat-square" alt="Apache 2.0 licence"></a>
  <img src="https://img.shields.io/badge/TanStack%20Start-18181b?style=flat-square" alt="TanStack Start">
  <img src="https://img.shields.io/badge/React%2019-18181b?style=flat-square&logo=react" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-18181b?style=flat-square&logo=typescript" alt="TypeScript">
  <img src="https://img.shields.io/badge/Tailwind%204-18181b?style=flat-square&logo=tailwindcss" alt="Tailwind CSS 4">
</p>

<p align="center">
  <a href="https://orbit.oopc.cc"><b>Website</b></a>
  &nbsp;·&nbsp;
  <a href="https://orbit.oopc.cc/docs"><b>Docs</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/ittking/orbit#quickstart"><b>Install orbit</b></a>
  &nbsp;·&nbsp;
  <a href="docs/design.md"><b>How it's built</b></a>
</p>

<br>

<p align="center">
  <img src="public/screens/projects.webp" alt="The orbit dashboard: a team's apps with their latest deployments, traffic and this month's usage" width="100%">
</p>

## What's in it

Everything you'd look for on a hosting platform, where you'd expect to find it:

- **Apps and deployments.** Every app with its latest deployment and traffic. Each deployment with its build log, its source files and its own URL. Promote, redeploy or roll back from any of them.
- **Logs.** Every request with what the app printed for it, filtered by status, path, region, cache result and more, or followed live.
- **Observability.** Requests, errors, durations and cold starts per route, the outside APIs your apps call, middleware and the cache.
- **Web Analytics.** Visitors, pages, referrers and custom events, without cookies.
- **Firewall.** Custom rules, rate limits, IP blocks, bot challenges and attack mode, with the traffic each one stopped.
- **Domains, environment variables, cron jobs, queues, workflows and Git.** Everything an app needs to go live, including deploy hooks and per-branch domains.
- **Resources.** Track CPU, memory, disk and app traffic on your VPS.
- **Team.** GitHub sign-in, owners and members, notifications, email and webhooks.

The same build serves the [public site](https://orbit.oopc.cc) and documentation when separate public and console origins are configured.

<table>
  <tr>
    <td width="50%"><img src="public/screens/deployments.webp" alt="An app's deployments"></td>
    <td width="50%"><img src="public/screens/logs.webp" alt="Request logs"></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screens/firewall.webp" alt="Firewall"></td>
    <td width="50%"><img src="public/screens/observability.webp" alt="Observability"></td>
  </tr>
</table>

## Using it

The [server installer](../docs/install.md) includes the dashboard. Use `sudo orbit sign-in` on your VPS to create a one-time sign-in link.

## Develop

You need Node.js 24 or newer, Rust with cached dependencies and a [local SMTP configuration](docs/workspace-preview.md).

```bash
npm ci
npm run dev:vps
```

Open the [dashboard](http://127.0.0.1:3041), [site](http://127.0.0.1:3042) or [documentation](http://127.0.0.1:3042/docs).
The development servers use a loopback Rust backend, persistent SQLite storage and real email sign-in. Stop them with Ctrl+C.
Run `npm run typecheck` and `npm test` before submitting changes.

## How it's built

TanStack Start (React 19, Vite, Nitro), Tailwind CSS 4 and shadcn/ui, with fonts self-hosted from Fontsource. The charts are hand-drawn SVG, with no chart library.

| Path | What it is |
|---|---|
| `src/routes/` | File routes. `_app.*` are team pages, `_app.projects.$project.*` an app's, `_app.settings.*` the team settings. |
| `src/components/` | The pages' parts. `ui/` holds the shadcn/ui components. |
| `src/lib/api.ts` | The server functions every page reads and every change goes through, with their input checks. |
| `src/server/` | Server-only code: local state and metrics queries, sign-in, the control function, GitHub webhooks. |
| `src/lib/data/fixtures.ts`, `src/server/*sample*.ts` | The sample data. |
| `src/site/` | orbit.oopc.cc's landing page and docs. |
| `docs/design.md` | How the dashboard looks and works underneath, page by page. |

Reads use the local Orbit store and logs. Mutations go through the control service, which checks permissions before changing an app.

## Contributing

Issues and pull requests are welcome. For anything bigger than a fix, please open an issue first so we can agree on the approach before you write the code. Run `npm run typecheck` before you send a pull request, and include a screenshot when the change is visible.

## Security

Please report security problems privately, not in a public issue: use this repository's **Security** tab, then **Report a vulnerability**.

## Licence

Open source under the [Apache License 2.0](LICENSE). The orbit name and logo aren't covered by the licence.
