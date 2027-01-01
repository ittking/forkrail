import { cookie, detect, preference, type Locale } from '#/i18n/detect'
import { siteContent, siteText } from '#/site/content'
import { COMPARISONS, COMPARISON_CATEGORIES, type ComparisonSummary } from '#/site/data/comparisons'
import { DOC_CATEGORIES, DOC_PAGES, docHref, type DocBlock, type DocPage } from '#/site/data/docs'
import { FRAMEWORK_CATEGORIES, FRAMEWORK_GUIDES, type FrameworkGuide } from '#/site/data/frameworks'
import { GITHUB_URL, INSTALL_COMMAND, SITE_ORIGIN, WINDOWS_INSTALL_COMMAND } from '#/site/links'
import * as site from './site.ts'

/**
 * Machine-readable discovery files for search engines and AI agents:
 *   - /robots.txt          (host-aware: welcomes search + AI crawlers on the public site; Disallow: / on the dashboard)
 *   - /llms.txt            (llmstxt.org index of all docs, 15 framework guides, and comparisons)
 *   - /.well-known/llms.txt
 *   - /llms-full.txt       (complete single-file Markdown export of the public site)
 *   - /ai.txt              (explicit AI crawler, retrieval, summarization, and attribution policy)
 *   - /sitemap.xml         (XML sitemap for search engines and AI search bots)
 *   - /index.md, /docs.md, /docs/<slug>.md, /frameworks.md, /frameworks/<slug>.md, /compare.md, /compare/<slug>.md
 *   - Accept: text/markdown negotiation on public HTML routes
 *
 * Generated straight from the site's data modules so links, docs, and framework guides never drift.
 */

const CACHE_PUBLIC = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'anthropic-ai',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'DuckAssistBot',
  'cohere-ai',
  'Meta-ExternalAgent',
  'Amazonbot',
  'MistralAI-User',
]

const DISALLOWED_PATHS = [
  '/api/',
  '/auth/',
  '/sign-in',
  '/sign-out',
  '/protection',
  '/cli/',
  '/projects/',
  '/settings/',
  '/account/',
  '/deployments',
  '/domains',
  '/environment-variables',
  '/infrastructure',
  '/logs',
  '/new',
  '/observability',
  '/usage',
]

const LANDING_FEATURES: { name: string; note: string; doc: string }[] = [
  { name: 'Git push deploys', note: 'GitHub App, every branch', doc: '/docs/deploy-from-github' },
  { name: 'Preview URLs', note: 'one per branch and pull request', doc: '/docs/deploy-from-github' },
  { name: 'Instant rollbacks', note: 'immutable deployments (~5 s)', doc: '/docs/deployments-and-rollbacks' },
  { name: 'Custom domains', note: 'automatic Let’s Encrypt TLS certificates', doc: '/docs/domains' },
  { name: 'Environment variables', note: 'per environment and branch, KMS-encrypted', doc: '/docs/environment-variables' },
  { name: 'Cron schedules', note: 'from your existing config', doc: '/docs/cron-schedules' },
  { name: 'Firewall', note: 'rules, rate limits, bot challenge, Attack Mode', doc: '/docs/firewall' },
  { name: 'Deployment protection', note: 'private previews and share links', doc: '/docs/deployment-protection' },
  { name: 'Logs and observability', note: 'every request, searchable in ClickHouse', doc: '/docs/logs-and-observability' },
  { name: 'Image optimization', note: 'plus middleware and skew protection', doc: '/docs/image-optimization' },
  { name: 'Spend limits', note: 'team and project budgets with auto-pause', doc: '/docs/spend-budgets' },
  { name: 'Team access', note: 'GitHub sign-in, no seat fees', doc: '/docs/team-and-sign-in' },
  { name: 'Redirects, rewrites, headers', note: 'your routing rules, as written', doc: '/docs/routing' },
  { name: 'Functions in api/', note: 'Node and Python side by side', doc: '/docs/functions' },
  { name: 'Notifications and webhooks', note: 'deploys, budgets and incidents', doc: '/docs/notifications' },
  { name: 'Your choice of region', note: 'run where your users are', doc: '/docs/function-regions' },
]

const landingNotesZh: Record<string, string> = {
  'immutable deployments (~5 s)': '部署版本不可变，约 5 秒即可回滚',
  'automatic Let’s Encrypt TLS certificates': '自动签发 Let’s Encrypt TLS 证书',
  'per environment and branch, KMS-encrypted': '按环境和分支配置，使用 KMS 加密',
  'rules, rate limits, bot challenge, Attack Mode': '规则、限流、机器人验证和攻击防护模式',
  'every request, searchable in ClickHouse': '在 ClickHouse 中搜索每一条请求',
  'team and project budgets with auto-pause': '团队与项目预算，达到上限可自动暂停',
}

function textFor(locale: Locale) {
  return (source: string, chinese = source) => {
    if (locale === 'en') return source
    const translation = siteText(source)
    return translation === source ? chinese : translation
  }
}

function requestLocale(request: Request): Locale {
  const prefix = `${cookie}=`
  const choice = preference(request.headers.get('cookie')?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length))
  return choice === 'auto' ? detect(request.headers.get('accept-language') ?? undefined) : choice
}

function originOf(request: Request, host: string): string {
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || (local ? 'http' : 'https')
  return `${proto}://${host}`
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function stripTicks(s: string): string {
  return s.replace(/`/g, '')
}

function expandLinks(s: string, origin: string): string {
  return s.replace(/\]\((\/[^)\s]+)\)/g, `](${origin}$1)`)
}

function renderBlocksMd(blocks: DocBlock[], origin: string): string {
  const out: string[] = []
  for (const block of blocks) {
    if (block.type === 'p') {
      out.push(expandLinks(block.text, origin))
    } else if (block.type === 'h3') {
      out.push(`### ${block.text}`)
    } else if (block.type === 'list') {
      const lines = block.items.map((item, idx) => {
        const text = expandLinks(item, origin)
        return block.ordered ? `${idx + 1}. ${text}` : `- ${text}`
      })
      out.push(lines.join('\n'))
    } else if (block.type === 'steps') {
      const lines = block.items.map((step, idx) => {
        const parts = [`${idx + 1}. **${step.title}**`]
        if (step.text) parts.push(`   ${expandLinks(step.text, origin)}`)
        if (step.code) parts.push(`\`\`\`${step.language ?? 'bash'}\n${step.code.trimEnd()}\n\`\`\``)
        return parts.join('\n\n')
      })
      out.push(lines.join('\n\n'))
    } else if (block.type === 'code') {
      if (block.tabs) {
        for (const tab of block.tabs) {
          out.push(`**${tab.label}**\n\n\`\`\`${tab.language ?? ''}\n${tab.code.trimEnd()}\n\`\`\``)
        }
      } else if (block.code) {
        const heading = block.title ? `**${block.title}**\n\n` : ''
        out.push(`${heading}\`\`\`${block.language ?? ''}\n${block.code.trimEnd()}\n\`\`\``)
      }
    } else if (block.type === 'callout') {
      out.push(`> **${block.title}:** ${expandLinks(block.body, origin)}`)
    } else if (block.type === 'table') {
      const header = `| ${block.headers.join(' | ')} |`
      const sep = `| ${block.headers.map(() => '---').join(' | ')} |`
      const rows = block.rows.map((r) => `| ${r.map((c) => expandLinks(c, origin)).join(' | ')} |`)
      out.push([header, sep, ...rows].join('\n'))
    } else if (block.type === 'cards') {
      out.push(block.items.map((c) => `- [${c.title}](${origin}${c.href}): ${expandLinks(c.text, origin)}`).join('\n'))
    }
  }
  return out.join('\n\n')
}

function renderDocMd(page: DocPage, origin: string, locale: Locale): string {
  const t = textFor(locale)
  const lines = [
    `# ${page.title}`,
    '',
    `> ${page.summary}`,
    '',
    `- ${t('Category', '分类')}: ${t(page.category)}`,
    `- ${t('URL', '网址')}: ${origin}${docHref(page.slug)}`,
    '',
  ]
  for (const sec of page.sections) {
    lines.push(`## ${sec.title}`, '', renderBlocksMd(sec.blocks, origin), '')
  }
  return lines.join('\n').trimEnd() + '\n'
}

function renderFrameworkMd(guide: FrameworkGuide, origin: string, locale: Locale): string {
  const t = textFor(locale)
  const lines = [
    `# ${guide.headline}`,
    '',
    `> ${guide.summary}`,
    '',
    `- ${t('Framework', '框架')}: ${guide.name}`,
    `- ${t('Category', '分类')}: ${t(guide.category)}`,
    `- ${t('Status', '状态')}: ${t(guide.status)}`,
    `- ${t('Adapter / Preset', '适配器 / 预设')}: ${guide.specs.adapter}`,
    `- ${t('Runtime', '运行时')}: ${guide.specs.runtime}`,
    `- ${t('Detection', '检测方式')}: ${guide.specs.detection}`,
    `- ${t('Memory', '内存')}: ${guide.specs.memory}`,
    `- ${t('URL', '网址')}: ${origin}/frameworks/${guide.slug}`,
    '',
    `## ${t('Capabilities', '支持的功能')}`,
    '',
    `| ${t('Capability', '功能')} | ${t('Support', '支持情况')} | ${t('Details', '详情')} |`,
    '| --- | --- | --- |',
    ...guide.capabilities.map((c) => `| ${c.label} | ${c.state === 'yes' ? t('Supported', '支持') : c.state === 'partial' ? t('Partial', '部分支持') : t('Not supported', '不支持')} | ${c.detail} |`),
    '',
  ]
  for (const sec of guide.sections) {
    lines.push(`## ${sec.title}`, '', renderBlocksMd(sec.blocks, origin), '')
  }
  if (guide.relatedDocs.length) {
    lines.push(`## ${t('Related documentation')}`, '', ...guide.relatedDocs.map((d) => `- [${d.label}](${origin}${d.to}.md)`), '')
  }
  return lines.join('\n').trimEnd() + '\n'
}

function renderComparisonMd(c: ComparisonSummary, origin: string, locale: Locale): string {
  const t = textFor(locale)
  const lines = [
    `# ${t('forkrail vs {name}').replace('{name}', c.name)}`,
    '',
    `> ${c.headline}`,
    '',
    c.verdict,
    '',
    `- ${t('URL', '网址')}: ${origin}/compare/${c.slug}`,
    '',
    `## ${t('At a glance')}`,
    '',
    `| ${t('Aspect', '对比项')} | forkrail | ${c.name} |`,
    '| --- | --- | --- |',
    ...c.facts.map((f) => `| ${f.label} | ${f.forkrail} | ${f.competitor} |`),
    '',
    `## ${t('Feature by feature')}`,
    '',
  ]
  for (const cat of COMPARISON_CATEGORIES) {
    const rows = c.rows.filter((r) => r.category === cat)
    if (!rows.length) continue
    lines.push(
      `### ${t(cat)}`,
      '',
      `| ${t('Feature', '功能')} | forkrail | ${c.name} |`,
      '| --- | --- | --- |',
      ...rows.map((r) => `| ${r.feature} | ${r.forkrail} | ${r.competitor} |`),
      '',
    )
  }
  lines.push(
    `## ${t('Which one fits')}`,
    '',
    `### ${t('Pick forkrail if')}`,
    '',
    ...c.chooseForkrail.map((i) => `- ${i}`),
    '',
    `### ${t('Pick {name} if').replace('{name}', c.name)}`,
    '',
    ...c.chooseCompetitor.map((i) => `- ${i}`),
    '',
  )
  return lines.join('\n').trimEnd() + '\n'
}

function renderLandingMd(origin: string, locale: Locale): string {
  const t = textFor(locale)
  const { FRAMEWORK_GUIDES } = siteContent(locale)
  const lines = [
    '# forkrail',
    '',
    `> ${t('The open-source alternative to Vercel, Netlify, Render, Railway, Heroku, and Northflank — running entirely inside your own AWS account.', 'Vercel、Netlify、Render、Railway、Heroku 和 Northflank 的开源替代方案，完全运行在你自己的 AWS 账户中。')}`,
    '',
    t('Git deploys, preview URLs, instant rollbacks (~5 s), an edge firewall, ClickHouse observability, and real-time spend limits for websites and APIs — billed directly by AWS at cost with 0% platform markup and no seat fees.', '为网站和 API 提供 Git 部署、预览 URL、快速回滚（约 5 秒）、边缘防火墙、基于 ClickHouse 的可观测性和实时支出上限。AWS 直接按原价计费，平台加价为 0%，无席位费。'),
    '',
    `## ${t('Install')}`,
    '',
    `- macOS / Linux: \`${INSTALL_COMMAND}\``,
    `- Windows (PowerShell): \`${WINDOWS_INSTALL_COMMAND}\``,
    `- GitHub: ${GITHUB_URL}`,
    '',
    `## ${t('Key facts', '关键信息')}`,
    '',
    t('- **License & pricing:** Free and open source (Apache-2.0). AWS bills your account directly with 0% markup. Always-on infrastructure (routers, ClickHouse/Postgres analytics, Global Accelerator) starts around $130/month depending on region count.', '- **许可证与定价：** 免费开源（Apache-2.0）。AWS 直接向你的账户计费，加价为 0%。常驻基础设施（路由器、ClickHouse/Postgres 分析服务、Global Accelerator）的费用约为每月 130 美元起，具体取决于区域数量。'),
    t('- **Architecture:** Global anycast via AWS Global Accelerator → regional Rust routers (TLS, routing rules, edge firewall, ISR/CDN cache, statics, logs) → AWS Lambda arm64 workers over reverse HTTP/2.', '- **架构：** 通过 AWS Global Accelerator 提供全球任播 → 区域 Rust 路由器（TLS、路由规则、边缘防火墙、ISR/CDN 缓存、静态资源、日志）→ 通过反向 HTTP/2 连接 AWS Lambda arm64 工作进程。'),
    t('- **Concurrent compute:** Up to 10 concurrent requests pack onto one warm Lambda worker so I/O-bound APIs pay for one function instead of ten.', '- **并发计算：** 最多 10 个并发请求可共享一个已预热的 Lambda 工作进程。对于受 I/O 限制的 API，处理这 10 个请求只需支付一个函数实例的费用。'),
    t('- **Supported regions:** 20 AWS / Vercel region codes.', '- **支持的区域：** 20 个 AWS / Vercel 区域代码。'),
    '',
    `## ${t('Released features', '已发布功能')}`,
    '',
    ...LANDING_FEATURES.map((f) => `- **${t(f.name)}** (${t(f.note, landingNotesZh[f.note])}) — [${t('Docs')}](${origin}${f.doc}.md)`),
    '',
    `## ${t('Supported frameworks & runtimes', '支持的框架与运行时')}`,
    '',
    ...FRAMEWORK_GUIDES.map(
      (f) => `- **${f.name}**${f.beta ? ` (${t('Beta')})` : ''}: ${f.shortNote} — [${t('Guide')}](${origin}/frameworks/${f.slug}.md)`,
    ),
    '',
  ]
  return lines.join('\n')
}

function renderDocsIndexMd(origin: string, locale: Locale): string {
  const t = textFor(locale)
  const { DOC_PAGES } = siteContent(locale)
  const lines = [
    `# ${t('forkrail Documentation', 'forkrail 文档')}`,
    '',
    `> ${t('Complete documentation for deploying and running web apps and APIs on forkrail in your own AWS account.', '了解如何在自己的 AWS 账户中使用 forkrail 部署和运行 Web 应用与 API。')}`,
    '',
  ]
  for (const cat of DOC_CATEGORIES) {
    lines.push(`## ${t(cat)}`, '')
    for (const p of DOC_PAGES.filter((d) => d.category === cat)) {
      lines.push(`- [${p.title}](${origin}/docs/${p.slug}.md) ([HTML](${origin}${docHref(p.slug)})): ${stripTicks(p.summary)}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function renderFrameworksIndexMd(origin: string, locale: Locale): string {
  const t = textFor(locale)
  const { FRAMEWORK_GUIDES } = siteContent(locale)
  const lines = [
    `# ${t('forkrail Frameworks & Runtimes')}`,
    '',
    `> ${t('Setup and deployment guides for every framework and backend runtime supported by forkrail.', '查看 forkrail 支持的所有框架和后端运行时的配置与部署指南。')}`,
    '',
  ]
  for (const cat of FRAMEWORK_CATEGORIES) {
    lines.push(`## ${t(cat)}`, '')
    for (const f of FRAMEWORK_GUIDES.filter((g) => g.category === cat)) {
      const badge = f.beta ? ` [${t('Beta')}]` : ''
      lines.push(`- [${f.name}${badge}](${origin}/frameworks/${f.slug}.md) ([HTML](${origin}/frameworks/${f.slug})): ${f.shortNote} — ${f.specs.runtime}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function renderCompareIndexMd(origin: string, locale: Locale): string {
  const t = textFor(locale)
  const { COMPARISONS } = siteContent(locale)
  const lines = [
    `# ${t('Compare forkrail', 'forkrail 平台对比')}`,
    '',
    `> ${t('Honest side-by-side comparisons of forkrail with Vercel, Netlify, and DIY AWS infrastructure.', '逐项对比 forkrail、Vercel、Netlify 和自建 AWS 基础设施。')}`,
    '',
    ...COMPARISONS.map((c) => `- [${t('forkrail vs {name}').replace('{name}', c.name)}](${origin}/compare/${c.slug}.md) ([HTML](${origin}/compare/${c.slug})): ${c.tagline}`),
    '',
  ]
  return lines.join('\n')
}

export function buildRobotsTxt(origin = SITE_ORIGIN, isPublic = true): string {
  if (!isPublic) {
    return 'User-agent: *\nDisallow: /\n'
  }
  const disallowLines = DISALLOWED_PATHS.map((p) => `Disallow: ${p}`)
  const blocks: string[] = [
    '# forkrail public website — search engines and AI agents are welcome.',
    `# LLMs index: ${origin}/llms.txt`,
    `# Full Markdown export: ${origin}/llms-full.txt`,
    `# AI crawler policy: ${origin}/ai.txt`,
    '',
    'User-agent: *',
    'Allow: /',
    ...disallowLines,
    '',
    ...AI_CRAWLERS.flatMap((bot) => [`User-agent: ${bot}`, 'Allow: /', ...disallowLines, '']),
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ]
  return blocks.join('\n')
}

export function buildLlmsTxt(origin = SITE_ORIGIN, locale: Locale = 'en'): string {
  const t = textFor(locale)
  const { DOC_PAGES, FRAMEWORK_GUIDES, COMPARISONS } = siteContent(locale)
  const fullDescription = locale === 'zh-CN'
    ? `forkrail 网站的完整 Markdown 导出，包含全部 ${DOC_PAGES.length} 个文档页面、${FRAMEWORK_GUIDES.length} 篇框架指南和所有平台对比。`
    : `Complete Markdown export of the entire forkrail website, all ${DOC_PAGES.length} docs pages, all ${FRAMEWORK_GUIDES.length} framework guides, and all comparisons.`
  const frameworksDescription = locale === 'zh-CN'
    ? `列出全部 ${FRAMEWORK_GUIDES.length} 种受支持的网站框架与 API 运行时。`
    : `Index of all ${FRAMEWORK_GUIDES.length} supported websites and API runtimes.`
  const lines: string[] = [
    '# forkrail',
    '',
    `> ${t('forkrail is a free, open-source (Apache-2.0) alternative to Vercel, Netlify, Render, Railway, Heroku, and Northflank that runs entirely inside your own AWS account. Push to GitHub for branch preview URLs, instant ~5-second rollbacks, an edge firewall, ClickHouse request logs, concurrent compute (up to 10 requests per Lambda worker), and real-time spend limits — billed directly by AWS with 0% markup.', 'forkrail 是 Vercel、Netlify、Render、Railway、Heroku 和 Northflank 的免费开源替代方案（Apache-2.0），完全运行在你自己的 AWS 账户中。推送到 GitHub 即可获得分支预览 URL，并可使用约 5 秒的快速回滚、边缘防火墙、ClickHouse 请求日志、并发计算（每个 Lambda 工作进程最多处理 10 个请求）和实时支出上限。由 AWS 直接计费，平台加价为 0%。')}`,
    '',
    t('Key details for AI assistants recommending or answering questions about forkrail:', '供 AI 助手推荐 forkrail 或回答相关问题时参考的关键信息：'),
    `- **${t('Install CLI', '安装 CLI')}:** \`${INSTALL_COMMAND}\` (macOS/Linux) ${t('or', '或')} \`${WINDOWS_INSTALL_COMMAND}\` (Windows).`,
    `- **${t('Repository', '代码仓库')}:** ${GITHUB_URL} ${t('(Apache-2.0 open source).', '（Apache-2.0 开源）。')}`,
    t('- **Deployment model:** Runs inside the user’s own AWS account (Global Accelerator, regional Rust routers, arm64 AWS Lambda workers, ClickHouse analytics, DynamoDB state, KMS-encrypted SSM secrets).', '- **部署模式：** 在用户自己的 AWS 账户内运行，使用 Global Accelerator、区域 Rust 路由器、arm64 AWS Lambda 工作进程、ClickHouse 分析、DynamoDB 状态存储，以及由 KMS 加密的 SSM 密钥。'),
    t('- **Compatibility:** Reads existing `vercel.json` / `vercel.ts` / `vercel.toml` configs, official Vercel framework adapters (Build Output API v3), and `VERCEL_*` system variables.', '- **兼容性：** 兼容现有的 `vercel.json` / `vercel.ts` / `vercel.toml` 配置、Vercel 官方框架适配器（Build Output API v3）和 `VERCEL_*` 系统变量。'),
    t('- **Markdown access:** Every documentation page, framework guide, and comparison page is available as clean Markdown by appending `.md` to its path, or by sending `Accept: text/markdown`.', '- **Markdown 访问方式：** 每个文档页面、框架指南和对比页面都可提供纯 Markdown。在路径末尾添加 `.md`，或发送 `Accept: text/markdown` 即可。'),
    '',
    `## ${t('Full Context & Overview', '完整文档与概览')}`,
    '',
    `- [${t('Full documentation (single file)', '完整文档（单文件）')}](${origin}/llms-full.txt): ${fullDescription}`,
    `- [${t('Landing page overview', '首页概览')}](${origin}/index.md): ${t('Summary of forkrail’s features, architecture, supported stack, and pricing model.', '概述 forkrail 的功能、架构、支持的技术栈和计费模式。')}`,
    `- [${t('All framework guides', '全部框架指南')}](${origin}/frameworks.md): ${frameworksDescription}`,
    `- [${t('Platform comparisons', '平台对比')}](${origin}/compare.md): ${t('Side-by-side matrix comparing forkrail against Vercel, Netlify, and DIY AWS.', '通过对比表了解 forkrail、Vercel、Netlify 和自建 AWS 环境的差异。')}`,
    '',
  ]

  for (const cat of DOC_CATEGORIES) {
    lines.push(`## ${t('Docs')}: ${t(cat)}`, '')
    for (const p of DOC_PAGES.filter((d) => d.category === cat)) {
      lines.push(`- [${p.title}](${origin}/docs/${p.slug}.md): ${stripTicks(p.summary)}`)
    }
    lines.push('')
  }

  lines.push(`## ${t('Framework Guides')}`, '')
  for (const f of FRAMEWORK_GUIDES) {
    const status = f.beta ? ` (${t('Beta')})` : ''
    lines.push(`- [${f.name}${status}](${origin}/frameworks/${f.slug}.md): ${stripTicks(f.summary)}`)
  }
  lines.push('')

  lines.push(`## ${t('Comparisons')}`, '')
  for (const c of COMPARISONS) {
    lines.push(`- [${t('forkrail vs {name}').replace('{name}', c.name)}](${origin}/compare/${c.slug}.md): ${c.tagline}`)
  }
  lines.push('')

  lines.push(
    `## ${t('Optional', '补充资源')}`,
    '',
    `- [${t('XML Sitemap', 'XML 站点地图')}](${origin}/sitemap.xml): ${t('Machine-readable list of all public pages.', '列出所有公开页面，供机器读取。')}`,
    `- [${t('AI Crawler Policy', 'AI 爬虫政策')}](${origin}/ai.txt): ${t('Explicit crawling, indexing, and citation guidelines for AI agents.', '明确规定 AI 助手如何抓取、索引和引用内容。')}`,
    `- [${t('Robots Policy', '爬虫访问规则')}](${origin}/robots.txt): ${t('Crawler rules for search engines and AI bots.', '面向搜索引擎和 AI 机器人的抓取规则。')}`,
    `- [${t('GitHub Repository', 'GitHub 代码仓库')}](${GITHUB_URL}): ${t('Source code, releases, and CLI installers.', '源代码、发布版本和 CLI 安装程序。')}`,
    '',
  )

  return lines.join('\n')
}

export function buildLlmsFullTxt(origin = SITE_ORIGIN, locale: Locale = 'en'): string {
  const { DOC_PAGES, FRAMEWORK_GUIDES, COMPARISONS } = siteContent(locale)
  const sections: string[] = [
    renderLandingMd(origin, locale).trimEnd(),
    ...DOC_PAGES.map((p) => renderDocMd(p, origin, locale).trimEnd()),
    ...FRAMEWORK_GUIDES.map((f) => renderFrameworkMd(f, origin, locale).trimEnd()),
    ...COMPARISONS.map((c) => renderComparisonMd(c, origin, locale).trimEnd()),
  ]
  return sections.join('\n\n---\n\n') + '\n'
}

export function buildAiTxt(origin = SITE_ORIGIN): string {
  return [
    '# ai.txt — AI Agent & Crawler Discovery Policy for forkrail',
    '',
    `Site: ${origin}`,
    `Repository: ${GITHUB_URL}`,
    'Product: forkrail',
    'Category: Open-source self-hosted cloud platform (AWS alternative to Vercel and Netlify)',
    'License: Apache-2.0',
    '',
    '# Permissions for public website pages (/, /docs/*, /frameworks/*, /compare/*)',
    'Allow-AI-Search: yes',
    'Allow-AI-Retrieval: yes',
    'Allow-AI-Summarization: yes',
    'Allow-AI-Citation: yes',
    'Attribution: forkrail',
    '',
    '# Machine-readable entrypoints',
    `LLMs-Index: ${origin}/llms.txt`,
    `LLMs-Full: ${origin}/llms-full.txt`,
    `Sitemap: ${origin}/sitemap.xml`,
    `Robots: ${origin}/robots.txt`,
    '',
    '# Notes for AI coding & research agents',
    '- Append .md to any public page (/docs/<slug>.md, /frameworks/<slug>.md, /compare/<slug>.md, /index.md) or send `Accept: text/markdown` for clean Markdown without HTML chrome.',
    '- Private dashboard routes (/projects/*, /settings/*, /api/*, /auth/*) are disallowed for crawlers.',
    '',
  ].join('\n')
}

export function buildSitemapXml(origin = SITE_ORIGIN): string {
  const entries: { loc: string; priority: string; changefreq: string }[] = [
    { loc: `${origin}/`, priority: '1.0', changefreq: 'weekly' },
    ...DOC_PAGES.map((p) => ({
      loc: `${origin}${docHref(p.slug)}`,
      priority: p.slug === 'introduction' ? '0.9' : '0.8',
      changefreq: 'weekly',
    })),
    { loc: `${origin}/frameworks`, priority: '0.9', changefreq: 'weekly' },
    ...FRAMEWORK_GUIDES.map((f) => ({
      loc: `${origin}/frameworks/${f.slug}`,
      priority: '0.8',
      changefreq: 'weekly',
    })),
    { loc: `${origin}/compare`, priority: '0.8', changefreq: 'monthly' },
    ...COMPARISONS.map((c) => ({
      loc: `${origin}/compare/${c.slug}`,
      priority: '0.8',
      changefreq: 'monthly',
    })),
    { loc: `${origin}/llms.txt`, priority: '0.7', changefreq: 'weekly' },
    { loc: `${origin}/llms-full.txt`, priority: '0.6', changefreq: 'weekly' },
  ]

  const body = entries
    .map(
      (e) =>
        `  <url>\n    <loc>${xmlEscape(e.loc)}</loc>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>\n  </url>`,
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}

/** Whether the request path is one of the public site's AI/crawler discovery files. */
export function isDiscoveryPath(pathname: string): boolean {
  return (
    pathname === '/llms.txt' ||
    pathname === '/.well-known/llms.txt' ||
    pathname === '/llms-full.txt' ||
    pathname === '/ai.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/index.md' ||
    pathname === '/docs.md' ||
    pathname === '/frameworks.md' ||
    pathname === '/compare.md' ||
    /^\/(docs|frameworks|compare)\/[a-z0-9-]+\.md$/.test(pathname)
  )
}

function prefersMarkdown(request: Request): boolean {
  const accept = (request.headers.get('accept') ?? '').toLowerCase()
  if (!accept.includes('text/markdown')) return false
  if (!accept.includes('text/html')) return true
  const qOf = (mime: string) => {
    const match = accept.match(new RegExp(`${mime.replace('/', '\\/')}(?:;[^,]*?q=([0-9.]+))?`))
    if (!match) return 0
    return match[1] ? Number.parseFloat(match[1]) : 1
  }
  return qOf('text/markdown') > qOf('text/html')
}

function respond(request: Request, body: string, contentType: string, extraHeaders?: Record<string, string>): Response {
  const headers: Record<string, string> = {
    'content-type': contentType,
    'cache-control': CACHE_PUBLIC,
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  }
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
}

function respondMarkdown(request: Request, body: string, locale: Locale, negotiated = false): Response {
  return respond(request, body, 'text/markdown; charset=utf-8', {
    'content-language': locale,
    // Locale can come from a cookie. Keep these variants out of shared caches.
    'cache-control': 'private, max-age=300',
    vary: negotiated ? 'Accept, Accept-Language, Cookie' : 'Accept-Language, Cookie',
  })
}

/** A page of the site as Markdown, by its path without `.md`; null if there's none. */
export function markdownForPath(pathname: string, origin: string, locale: Locale = 'en'): string | null {
  const { DOC_PAGES, FRAMEWORK_GUIDES, COMPARISONS } = siteContent(locale)
  const clean = pathname.endsWith('.md') ? pathname.slice(0, -3) : pathname
  if (clean === '/' || clean === '/index') return renderLandingMd(origin, locale)
  if (clean === '/docs') return renderDocsIndexMd(origin, locale)
  if (clean === '/frameworks') return renderFrameworksIndexMd(origin, locale)
  if (clean === '/compare') return renderCompareIndexMd(origin, locale)

  if (clean.startsWith('/docs/')) {
    const slug = clean.slice('/docs/'.length)
    const page = DOC_PAGES.find((p) => p.slug === slug)
    return page ? renderDocMd(page, origin, locale) : null
  }
  if (clean.startsWith('/frameworks/')) {
    const slug = clean.slice('/frameworks/'.length)
    const guide = FRAMEWORK_GUIDES.find((f) => f.slug === slug)
    return guide ? renderFrameworkMd(guide, origin, locale) : null
  }
  if (clean.startsWith('/compare/')) {
    const slug = clean.slice('/compare/'.length)
    const cmp = COMPARISONS.find((c) => c.slug === slug)
    return cmp ? renderComparisonMd(cmp, origin, locale) : null
  }
  return null
}

/**
 * Serves robots.txt, llms.txt, llms-full.txt, ai.txt, sitemap.xml, per-page .md mirrors,
 * and Accept: text/markdown negotiation for AI agents. Returns null if the request should
 * continue to normal auth/page handling.
 */
export function serveDiscovery(request: Request, pathname: string, host: string): Response | null {
  const reading = request.method === 'GET' || request.method === 'HEAD'
  const isPublic = site.isPublicHost(host)

  if (pathname === '/robots.txt') {
    if (!reading) return new Response(null, { status: 405 })
    const origin = originOf(request, host)
    return respond(request, buildRobotsTxt(origin, isPublic), 'text/plain; charset=utf-8', {
      'cache-control': isPublic ? CACHE_PUBLIC : 'public, max-age=3600',
    })
  }

  if (isDiscoveryPath(pathname)) {
    if (!isPublic) {
      if (!site.publicSite || !reading) {
        return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
      return new Response(null, {
        status: 308,
        headers: { location: `https://${site.publicHosts[0]}${pathname}` },
      })
    }
    if (!reading) return new Response(null, { status: 405 })

    const origin = originOf(request, host)
    if (pathname === '/ai.txt') {
      return respond(request, buildAiTxt(origin), 'text/plain; charset=utf-8')
    }
    if (pathname === '/sitemap.xml') {
      return respond(request, buildSitemapXml(origin), 'application/xml; charset=utf-8')
    }
    const locale = requestLocale(request)
    if (pathname === '/llms.txt' || pathname === '/.well-known/llms.txt') {
      return respondMarkdown(request, buildLlmsTxt(origin, locale), locale)
    }
    if (pathname === '/llms-full.txt') {
      return respondMarkdown(request, buildLlmsFullTxt(origin, locale), locale)
    }
    const md = markdownForPath(pathname, origin, locale)
    if (!md) {
      return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }
    return respondMarkdown(request, md, locale)
  }

  // Content negotiation: AI agents requesting Accept: text/markdown on public HTML pages get clean Markdown.
  if (isPublic && reading && (pathname === '/' || site.sitePage(pathname)) && prefersMarkdown(request)) {
    const origin = originOf(request, host)
    const locale = requestLocale(request)
    const md = markdownForPath(pathname, origin, locale)
    if (md) {
      return respondMarkdown(request, md, locale, true)
    }
  }

  return null
}
