import type { DocPage } from './types'

export const GET_STARTED_PAGES: DocPage[] = [
  {
    "slug": "introduction",
    "category": "Get started",
    "title": "Introduction",
    "summary": "Orbit is an open-source platform for deploying websites and APIs to your own Linux VPS. Push a branch for a preview, ship to production, and roll back from the dashboard or CLI.",
    "description": "Learn how to self-host Orbit on a VPS and use Git deployments, custom domains, logs, resource monitoring and backups.",
    "sections": [
      {
        "id": "what-it-is",
        "title": "What Orbit is",
        "blocks": [
          {
            "type": "p",
            "text": "Orbit runs the router, dashboard, build service and application processes on a Linux server you manage. It serves static files and runs dynamic apps in isolated Linux services."
          },
          {
            "type": "p",
            "text": "Orbit is licensed under Apache-2.0. The source and release downloads are on [GitHub](https://github.com/ittking/orbit). You administer the VPS, DNS and backups."
          }
        ]
      },
      {
        "id": "features",
        "title": "What you can do",
        "blocks": [
          {
            "type": "list",
            "items": [
              "[Deploy from GitHub](/docs/deploy-from-github): builds on push, preview URLs for branches and production from the configured branch.",
              "[Configure builds and routes](/docs/vercel-json) in `vercel.json`, and [attach custom domains](/docs/domains).",
              "[Inspect requests and VPS resources](/docs/logs-and-observability) and [prepare backups](/docs/server-care#backups)."
            ]
          }
        ]
      },
      {
        "id": "how-it-fits",
        "title": "How the pieces fit",
        "blocks": [
          {
            "type": "p",
            "text": "Start with [How Orbit works](/docs/how-orbit-works) to understand the request path and the responsibilities of operating one VPS."
          }
        ]
      },
      {
        "id": "next-steps",
        "title": "Where to go next",
        "blocks": [
          {
            "type": "p",
            "text": "Follow the [Quickstart](/docs/quickstart), check the [installation requirements](/docs/install), or use the [migration checklist](/docs/moving-from-vercel)."
          }
        ]
      }
    ]
  },
  {
    "slug": "quickstart",
    "category": "Get started",
    "title": "Quickstart",
    "summary": "Install Orbit on one VPS, sign in, and deploy a preview before releasing to production.",
    "description": "Set up a Linux VPS, verify the dashboard, and deploy and check your first Orbit project.",
    "sections": [
      {
        "id": "before-you-start",
        "title": "Before you start",
        "blocks": [
          {
            "type": "p",
            "text": "Use a VPS that meets the [installation requirements](/docs/install#requirements). If the machine already hosts services on ports `80` or `443`, start on a separate VPS. Run only commands meant for the machine you are connected to."
          }
        ]
      },
      {
        "id": "install",
        "title": "Install and sign in",
        "blocks": [
          {
            "type": "p",
            "text": "On the target VPS, run the server installer. Review the checks and open the dashboard link it prints. If you need a new one-time link, run `sudo orbit sign-in` on the VPS."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "curl -fsSL https://orbit.oopc.cc/server | sudo sh"
          }
        ]
      },
      {
        "id": "first-deploy",
        "title": "Deploy a preview and production",
        "blocks": [
          {
            "type": "p",
            "text": "On your development machine, install a supported CLI release and sign in to the dashboard address shown by your installer. Replace the example URL with your own dashboard URL."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "curl -fsSL https://orbit.oopc.cc/install | sh\norbit login https://console.example.com"
          },
          {
            "type": "p",
            "text": "Run these from a project folder. Open the preview URL and check the build and runtime logs before running the production command."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "orbit deploy\norbit deploy --prod"
          }
        ]
      },
      {
        "id": "next",
        "title": "Next steps",
        "blocks": [
          {
            "type": "p",
            "text": "See [Domains](/docs/domains), [GitHub deployments](/docs/deploy-from-github), [Logs and observability](/docs/logs-and-observability), and [Backups](/docs/server-care#backups)."
          }
        ]
      }
    ]
  },
  {
    "slug": "install",
    "category": "Get started",
    "title": "Install Orbit on a VPS",
    "summary": "Prepare a Linux VPS, install Orbit, and choose how visitors and teammates reach it.",
    "description": "Check VPS requirements, install Orbit and the CLI, configure application and dashboard addresses, and verify the installation.",
    "sections": [
      {
        "id": "get-the-cli",
        "title": "Get the CLI",
        "blocks": [
          {
            "type": "p",
            "text": "Check the supported builds on the [release page](https://github.com/ittking/orbit/releases). The initial release targets Ubuntu 24.04 on Linux x86_64. The following command installs just the CLI."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "curl -fsSL https://orbit.oopc.cc/install | sh\norbit --version"
          }
        ]
      },
      {
        "id": "requirements",
        "title": "VPS requirements",
        "blocks": [
          {
            "type": "list",
            "items": [
              "Use Ubuntu 24.04 on Linux x86_64 for the initial release. The installer also checks for systemd, cgroup v2, compatible processor architecture and available ports.",
              "Allow at least 1 GB RAM and 5 GB free under `/var/lib`. Allow at least 2 GB RAM for larger builds and keep extra disk space for deployments, logs and application data.",
              "Keep SSH access. Orbit checks TCP ports `80`, `443`, `4747` and `4748`; see [server addresses](/docs/server#addresses) for DNS and port-based access."
            ]
          }
        ]
      },
      {
        "id": "run-it",
        "title": "Run the installer",
        "blocks": [
          {
            "type": "p",
            "text": "Run this on the target VPS. When it finishes, use the sign-in link it prints. You can also use a supported CLI to install over SSH."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "curl -fsSL https://orbit.oopc.cc/server | sudo sh"
          },
          {
            "type": "p",
            "text": "Replace the documentation IP address with your VPS address. The check command runs preflight checks without installing."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "orbit install root@203.0.113.7 --check\norbit install root@203.0.113.7"
          }
        ]
      },
      {
        "id": "what-it-creates",
        "title": "What the installer sets up",
        "blocks": [
          {
            "type": "p",
            "text": "The installer puts the Orbit services on the VPS and records configuration under `/etc/orbit`. Persistent server data lives under `/var/lib/orbit`. See [How Orbit works](/docs/how-orbit-works) for the role of each service."
          }
        ]
      },
      {
        "id": "changing-answers",
        "title": "DNS and separate origins",
        "blocks": [
          {
            "type": "p",
            "text": "See [server addresses](/docs/server#addresses) for DNS records and the optional separate public and console origins. Confirm DNS and TLS work for every configured hostname before deploying production traffic."
          }
        ]
      },
      {
        "id": "troubleshooting",
        "title": "Verify and troubleshoot",
        "blocks": [
          {
            "type": "p",
            "text": "Run the doctor on the VPS after installation. If the dashboard cannot be reached, first check that its host or IP is correct, then check the system and provider firewall rules."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "sudo orbit server doctor"
          }
        ]
      },
      {
        "id": "upgrade",
        "title": "Upgrade",
        "blocks": [
          {
            "type": "p",
            "text": "Check [Backups and upgrades](/docs/server-care#upgrade) before applying a new server release."
          }
        ]
      },
      {
        "id": "uninstall",
        "title": "Uninstall",
        "blocks": [
          {
            "type": "p",
            "text": "Uninstalling deletes the apps and their data. See [Uninstall](/docs/server-care#uninstall) and verify an off-server backup first."
          }
        ]
      }
    ]
  },
  {
    "slug": "how-orbit-works",
    "category": "Get started",
    "title": "How Orbit works",
    "summary": "How a request, a build and its logs move through a self-hosted Orbit installation.",
    "description": "Understand the VPS router, app processes, build isolation, deployment state and resource monitoring.",
    "sections": [
      {
        "id": "request-path",
        "title": "The request path",
        "blocks": [
          {
            "type": "p",
            "text": "The router accepts requests for configured hosts and applies protection, firewall rules and routing. Static assets and cached responses can be served there. Dynamic requests reach the application process on the same VPS."
          }
        ]
      },
      {
        "id": "workers",
        "title": "Application processes",
        "blocks": [
          {
            "type": "p",
            "text": "The process starts when needed and can serve additional requests. Set the project’s limits under [Function settings](/docs/functions). CPU and memory are shared with the rest of the VPS; see [Busy times and builds](/docs/server-busy)."
          }
        ]
      },
      {
        "id": "parts",
        "title": "Builds, data and logs",
        "blocks": [
          {
            "type": "list",
            "items": [
              "The build service runs builds on the VPS by default. A GitHub repository can opt into [GitHub builds](/docs/server-busy#github).",
              "Use [project disks and Postgres](/docs/server-data) for persistent application data and [resource monitoring](/docs/logs-and-observability#resources) to see how the server is doing."
            ]
          }
        ]
      },
      {
        "id": "security-model",
        "title": "Isolation and operating responsibility",
        "blocks": [
          {
            "type": "p",
            "text": "Apps and builds are isolated from one another, but all share the VPS kernel. Use a separate server for untrusted workloads. A VPS outage can take down the apps on it, so keep and test [off-server backups](/docs/server-care#backups)."
          }
        ]
      }
    ]
  },
  {
    "slug": "moving-from-vercel",
    "category": "Get started",
    "title": "Moving from Vercel",
    "summary": "Move one project at a time. Verify an Orbit preview, migrate the data, and switch the production domain only after the VPS is ready.",
    "description": "Audit your Vercel configuration, migrate environment variables and data, test a preview, and plan the DNS cutover.",
    "sections": [
      {
        "id": "what-carries-over",
        "title": "Check compatibility",
        "blocks": [
          {
            "type": "p",
            "text": "Keep your existing `vercel.json` and review it against the [supported keys](/docs/vercel-json). Check your [framework](/docs/frameworks), build command and runtime versions."
          }
        ]
      },
      {
        "id": "steps",
        "title": "Move a project",
        "blocks": [
          {
            "type": "list",
            "items": [
              "[Deploy a preview](/docs/deploy) or connect the repository through [GitHub](/docs/deploy-from-github).",
              "Add [environment variables](/docs/environment-variables) and redeploy. Use separate preview values and keep secrets out of Git.",
              "Copy persistent data separately. Test sign-in, uploads, scheduled jobs and any external callbacks against your preview before sending traffic to it."
            ]
          }
        ]
      },
      {
        "id": "vercel-only-services",
        "title": "Review external service dependencies",
        "blocks": [
          {
            "type": "p",
            "text": "Review any services that depended on Vercel-managed credentials or APIs. Orbit supports [Files and Edge Config](/docs/storage), [Queues and Workflows](/docs/queues), and [Web Analytics](/docs/web-analytics), but existing data and credentials do not migrate automatically."
          }
        ]
      },
      {
        "id": "checklist",
        "title": "Cutover checklist",
        "blocks": [
          {
            "type": "p",
            "text": "Check DNS and TLS, then follow [domain cutover](/docs/domains#move-without-downtime). Keep your previous deployment reachable until you can verify the switch and have an application data rollback plan."
          }
        ]
      }
    ]
  },
  {
    "slug": "vercel-differences",
    "category": "Get started",
    "title": "Differences from Vercel",
    "summary": "Orbit supports familiar deployment and configuration workflows on a VPS you operate. Check the features that behave differently before moving a project.",
    "description": "Compare Git previews, routing, compute capacity, observability, and operation of a self-hosted VPS installation.",
    "sections": [
      {
        "id": "same",
        "title": "Familiar workflows",
        "blocks": [
          {
            "type": "p",
            "text": "Use [Git previews](/docs/deploy-from-github), [production promotion and rollback](/docs/deployments-and-rollbacks), and supported [vercel.json settings](/docs/vercel-json)."
          }
        ]
      },
      {
        "id": "different",
        "title": "What changes on a VPS",
        "blocks": [
          {
            "type": "list",
            "items": [
              "Your VPS provides the CPU, memory and disk. Check [server capacity](/docs/server-busy) and [resource monitoring](/docs/logs-and-observability#resources).",
              "You control domains, application data, patches and recovery. [Backups and upgrades](/docs/server-care) are part of operating the installation."
            ]
          }
        ]
      },
      {
        "id": "not-yet",
        "title": "Check feature support",
        "blocks": [
          {
            "type": "p",
            "text": "Orbit supports a subset of Vercel’s configuration and APIs. Use the [configuration reference](/docs/vercel-json) and [framework support list](/docs/frameworks) to verify a setting before relying on it."
          }
        ]
      }
    ]
  }
]
