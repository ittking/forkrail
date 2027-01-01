export type SupportState = 'yes' | 'no' | 'partial'

export type ComparisonCategory = 'Hosting and ownership' | 'Deployment workflow' | 'Frameworks and config' | 'Monitoring and safety'

export type ComparisonRow = {
  category: ComparisonCategory
  feature: string
  orbit: string
  orbitState: SupportState
  competitor: string
  competitorState: SupportState
}

export type ComparisonSummary = {
  slug: 'vercel' | 'netlify' | 'vps-diy'
  /** the other option's name, as used in sentences */
  name: string
  /** one line for the list of comparisons */
  tagline: string
  /** the page's headline */
  headline: string
  /** two or three plain sentences: what is the same, what is different */
  verdict: string
  competitorType: string
  facts: { label: string; orbit: string; competitor: string }[]
  rows: ComparisonRow[]
  chooseOrbit: string[]
  chooseCompetitor: string[]
}

export const COMPARISON_CATEGORIES: ComparisonCategory[] = [
  'Hosting and ownership',
  'Deployment workflow',
  'Frameworks and config',
  'Monitoring and safety',
]

export const COMPARISONS: ComparisonSummary[] = [
  {
    slug: "vercel",
    name: "Vercel",
    tagline: "A Git-to-preview workflow on a server you operate.",
    headline: "Deploy to your VPS with a familiar Vercel workflow.",
    verdict: "Both support Git deploys, previews and rollbacks. Orbit reads compatible Vercel configuration and runs your workloads on your Ubuntu VPS. Vercel operates the hosting infrastructure for you.",
    competitorType: "Managed hosting",
    facts: [
      {"label": "Where apps run", "orbit": "Your Ubuntu VPS", "competitor": "Vercel’s hosted infrastructure"},
      {"label": "Where logs and app data live", "orbit": "On infrastructure you operate", "competitor": "Vercel’s hosted infrastructure"},
      {"label": "How you deploy", "orbit": "GitHub or the Orbit CLI", "competitor": "Git or the Vercel CLI"},
      {"label": "Who operates the server", "orbit": "Your team", "competitor": "Vercel"},
    ],
    rows: [
      {"category": "Hosting and ownership", "feature": "Run on your own VPS", "orbit": "Builds, the router and apps run on your VPS", "orbitState": "yes", "competitor": "Vercel’s hosted infrastructure", "competitorState": "no"},
      {"category": "Deployment workflow", "feature": "Preview deployments", "orbit": "Preview URLs for branches and pull requests", "orbitState": "yes", "competitor": "Preview deployments from Git", "competitorState": "yes"},
      {"category": "Deployment workflow", "feature": "Production rollback", "orbit": "Switch back to a retained deployment from the dashboard or CLI", "orbitState": "yes", "competitor": "Promote or roll back through Vercel’s deployment tools", "competitorState": "yes"},
      {"category": "Frameworks and config", "feature": "Existing Vercel configuration", "orbit": "Supports vercel.json routing and compatible framework adapters", "orbitState": "yes", "competitor": "Uses vercel.json and Vercel framework adapters", "competitorState": "yes"},
      {"category": "Monitoring and safety", "feature": "VPS resource monitoring", "orbit": "Inspect CPU and memory alongside request traffic and logs", "orbitState": "yes", "competitor": "Platform observability for apps running on the service", "competitorState": "partial"},
      {"category": "Monitoring and safety", "feature": "Deployment access", "orbit": "Protect preview deployments and manage team access", "orbitState": "yes", "competitor": "Deployment Protection and project access controls", "competitorState": "yes"},
    ],
    chooseOrbit: [
      "You want to run applications, logs and builds on your own VPS.",
      "You want to bring a compatible Vercel app and test it on your own infrastructure.",
    ],
    chooseCompetitor: [
      "You prefer the provider to operate the hosting infrastructure.",
      "You rely on Vercel-specific services or its managed global network.",
    ],
  },
  {
    slug: "netlify",
    name: "Netlify",
    tagline: "Git previews and rollbacks for sites and APIs on your VPS.",
    headline: "Take your Git deployment workflow to a VPS.",
    verdict: "Both turn Git pushes into deploys with preview links. Orbit runs static sites and Node.js, Python, Go or Rust services on your VPS. Netlify runs sites on its managed platform.",
    competitorType: "Managed hosting",
    facts: [
      {"label": "Where apps run", "orbit": "Your Ubuntu VPS", "competitor": "Netlify’s hosted infrastructure"},
      {"label": "Where logs and app data live", "orbit": "On infrastructure you operate", "competitor": "Netlify’s hosted infrastructure"},
      {"label": "How you deploy", "orbit": "GitHub or the Orbit CLI", "competitor": "Git or the Netlify CLI"},
      {"label": "Who operates the server", "orbit": "Your team", "competitor": "Netlify"},
    ],
    rows: [
      {"category": "Hosting and ownership", "feature": "Run on your own VPS", "orbit": "Builds, the router and apps run on your VPS", "orbitState": "yes", "competitor": "Netlify’s hosted infrastructure", "competitorState": "no"},
      {"category": "Deployment workflow", "feature": "Preview deployments", "orbit": "Preview URLs for branches and pull requests", "orbitState": "yes", "competitor": "Deploy Previews and branch deploys", "competitorState": "yes"},
      {"category": "Deployment workflow", "feature": "Production rollback", "orbit": "Switch back to a retained deployment from the dashboard or CLI", "orbitState": "yes", "competitor": "Publish a previous deployment from the deploy history", "competitorState": "yes"},
      {"category": "Frameworks and config", "feature": "Static sites and backend services", "orbit": "Static delivery and native Node.js, Python, Go and Rust services", "orbitState": "yes", "competitor": "Static delivery with platform functions and framework integrations", "competitorState": "partial"},
      {"category": "Monitoring and safety", "feature": "VPS resource monitoring", "orbit": "Inspect CPU and memory alongside request traffic and logs", "orbitState": "yes", "competitor": "Platform observability for apps running on the service", "competitorState": "partial"},
      {"category": "Monitoring and safety", "feature": "Deployment access", "orbit": "Protect preview deployments and manage team access", "orbitState": "yes", "competitor": "Deploy protection and site access controls", "competitorState": "yes"},
    ],
    chooseOrbit: [
      "You want static sites and backend services on the same server.",
      "You want to manage VPS resources alongside deployments and logs.",
    ],
    chooseCompetitor: [
      "You want managed hosting for your sites.",
      "Your projects depend on Netlify-specific workflows or services.",
    ],
  },
  {
    slug: "vps-diy",
    name: "a manually managed VPS",
    tagline: "Keep control of the server and use Orbit for day-to-day deployment.",
    headline: "Run your VPS with deployment tools built in.",
    verdict: "Both approaches give you control of the server. Orbit supplies a deployment workflow, router, dashboard and logs. A manual setup gives you direct control over each component and leaves the integration to your team.",
    competitorType: "Manual VPS setup",
    facts: [
      {"label": "Where apps run", "orbit": "Your Ubuntu VPS", "competitor": "Your Ubuntu VPS"},
      {"label": "Where logs and app data live", "orbit": "On infrastructure you operate", "competitor": "On infrastructure you operate"},
      {"label": "How you deploy", "orbit": "GitHub or the Orbit CLI", "competitor": "Your own scripts and CI"},
      {"label": "Who operates the server", "orbit": "Your team", "competitor": "Your team"},
    ],
    rows: [
      {"category": "Hosting and ownership", "feature": "Run on your own VPS", "orbit": "Builds, the router and apps run on your VPS", "orbitState": "yes", "competitor": "You install and wire up the services", "competitorState": "yes"},
      {"category": "Deployment workflow", "feature": "Preview deployments", "orbit": "Preview URLs for branches and pull requests", "orbitState": "yes", "competitor": "Set up branch deploys and DNS yourself", "competitorState": "partial"},
      {"category": "Deployment workflow", "feature": "Production rollback", "orbit": "Switch back to a retained deployment from the dashboard or CLI", "orbitState": "yes", "competitor": "Keep release artifacts and write a rollback procedure", "competitorState": "partial"},
      {"category": "Frameworks and config", "feature": "Existing Vercel configuration", "orbit": "Supports vercel.json routing and compatible framework adapters", "orbitState": "yes", "competitor": "Implement equivalent routing and build configuration", "competitorState": "partial"},
      {"category": "Monitoring and safety", "feature": "VPS resource monitoring", "orbit": "Inspect CPU and memory alongside request traffic and logs", "orbitState": "yes", "competitor": "Install monitoring and configure log collection", "competitorState": "partial"},
      {"category": "Monitoring and safety", "feature": "Deployment access", "orbit": "Protect preview deployments and manage team access", "orbitState": "yes", "competitor": "Configure authentication and access rules for deployments", "competitorState": "partial"},
    ],
    chooseOrbit: [
      "You want a shared deployment workflow without maintaining separate integration scripts.",
      "You want to view deploys, logs and resources in one place.",
    ],
    chooseCompetitor: [
      "You need a custom reverse proxy, service layout or release process.",
      "Your team already maintains a deployment and monitoring stack it wants to keep.",
    ],
  },
]

export function getComparison(slug: string | undefined): ComparisonSummary | undefined {
  return COMPARISONS.find((c) => c.slug === slug)
}
