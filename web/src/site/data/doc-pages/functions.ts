import type { DocPage } from './types'

export const FUNCTION_PAGES: DocPage[] = [
  {
    "slug": "functions",
    "category": "Functions",
    "title": "Function and app settings",
    "summary": "Set memory, request timeouts, app copies and busy-time behavior for a project on your VPS.",
    "description": "Configure Orbit app processes and request limits. Learn which settings apply immediately and which take effect on the next deployment.",
    "sections": [
      {
        "id": "settings",
        "title": "Function settings",
        "blocks": [
          {
            "type": "p",
            "text": "Open the project’s **Settings → Resources**, or inspect and change settings in the CLI."
          },
          {
            "type": "code",
            "language": "bash",
            "code": "orbit project my-api\norbit project my-api --memory 1024 --max-duration 60\norbit project my-api --copies 2 --wait 15"
          },
          {
            "type": "table",
            "headers": [
              "Setting",
              "Default and behavior"
            ],
            "rows": [
              [
                "Memory per app copy",
                "Default: 640 MB. The VPS limits the memory available to each copy."
              ],
              [
                "Request timeout",
                "Default: 300 seconds. Set the project timeout or use `maxDuration` for a function."
              ],
              [
                "App copies",
                "Automatic by default, up to one per processor. Set `--copies` to cap them."
              ],
              [
                "Queue wait",
                "Default: 10 seconds. Set `--wait 0` to skip waiting."
              ]
            ]
          }
        ]
      },
      {
        "id": "precedence",
        "title": "Setting precedence",
        "blocks": [
          {
            "type": "p",
            "text": "For memory, the deploy’s `--memory` overrides matching `vercel.json` function settings, which override the project setting. A function’s `maxDuration` overrides the project timeout. Check the deployed values after changing project defaults."
          }
        ]
      },
      {
        "id": "memory",
        "title": "Memory and process restarts",
        "blocks": [
          {
            "type": "p",
            "text": "Memory settings apply to future deployments. If a copy goes over its memory limit, the server can stop it and start it when needed again. Inspect [app logs](/docs/logs-and-observability) before increasing the limit, and check the VPS has enough room for all copies."
          }
        ]
      },
      {
        "id": "max-duration",
        "title": "Request timeout and streaming",
        "blocks": [
          {
            "type": "p",
            "text": "A request that exceeds its allowed runtime can receive `504 FUNCTION_INVOCATION_TIMEOUT`; an already-started response can be cut short. Use [scheduled runs](/docs/cron-schedules), [queues](/docs/queues), or a [background program](/docs/server-data#daemons) for work that should be separate from the request."
          }
        ]
      },
      {
        "id": "max-workers",
        "title": "Copies and busy-time behavior",
        "blocks": [
          {
            "type": "p",
            "text": "Changes to copies, priority and queue wait apply without a redeploy. See [Busy times and builds](/docs/server-busy) for overflow routing and the build queue."
          }
        ]
      },
      {
        "id": "requests",
        "title": "Request limits",
        "blocks": [
          {
            "type": "p",
            "text": "See [Limits](/docs/limits) and [Error codes](/docs/errors). For long-lived connections, see [WebSockets](/docs/websockets)."
          }
        ]
      }
    ]
  },
  {
    "slug": "websockets",
    "category": "Functions",
    "title": "WebSockets",
    "seoTitle": "WebSockets: real-time connections from your functions",
    "summary": "Your functions accept WebSocket connections, as they do on Vercel. Apps that use ws, Socket.IO, Hono or upgradeWebSocket() from @vercel/functions run unchanged.",
    "description": "Use WebSockets on an Orbit VPS with Node.js, Next.js and Python. Learn how to reconnect, share state and manage open connections.",
    "sections": [
      {
        "id": "how-it-works",
        "title": "How it works",
        "blocks": [
          {
            "type": "p",
            "text": "A browser opens a socket with a `GET` request that asks to upgrade. Before the socket opens, that request goes through everything any request goes through: the firewall and its rate limits, deployment protection, middleware and your routes. Then your function answers it, as your own server would."
          },
          {
            "type": "list",
            "items": [
              "Each socket stays on the function instance that accepted it. One instance holds up to 500 sockets, beside the requests it answers.",
              "The headers and cookies your app sends with its answer reach the visitor, as on any response.",
              "A socket closes at its time limit, so clients reconnect. See [Limits](#limits) and [Reconnects](#reconnects).",
              "Each socket shows in your logs as one request with status `101`, with how long it was open and the bytes it carried."
            ]
          },
          {
            "type": "callout",
            "tone": "note",
            "title": "Redeploy once",
            "body": "Deployments made before your install had WebSockets answer an upgrade as a plain request. Deploy again to accept sockets."
          }
        ]
      },
      {
        "id": "node",
        "title": "Node.js",
        "blocks": [
          {
            "type": "p",
            "text": "Export your server from a file in `api/`, or run an app that listens on a port. The `ws` package, Socket.IO and the frameworks below work as they are."
          },
          {
            "type": "code",
            "tabs": [
              {
                "label": "ws",
                "language": "ts",
                "code": "// api/ws.ts\nimport http from 'node:http'\nimport { WebSocketServer } from 'ws'\n\nconst server = http.createServer()\nconst wss = new WebSocketServer({ server })\n\nwss.on('connection', (ws) => {\n  ws.on('message', (data) => ws.send(data))\n})\n\nexport default server"
              },
              {
                "label": "Express",
                "language": "ts",
                "code": "// api/server.ts\nimport { createServer } from 'node:http'\nimport express from 'express'\nimport { WebSocketServer } from 'ws'\n\nconst app = express()\nconst server = createServer(app)\nconst wss = new WebSocketServer({ server })\n\nwss.on('connection', (ws) => {\n  ws.on('message', (data) => ws.send(data))\n})\n\nexport default server"
              },
              {
                "label": "Hono",
                "language": "ts",
                "code": "// api/server.ts\nimport { serve, upgradeWebSocket } from '@hono/node-server'\nimport { Hono } from 'hono'\nimport { WebSocketServer } from 'ws'\n\nconst app = new Hono()\n\napp.get(\n  '/api/server',\n  upgradeWebSocket(() => ({\n    onMessage(event, ws) {\n      ws.send(event.data)\n    },\n  })),\n)\n\nconst wss = new WebSocketServer({ noServer: true })\n\nexport default serve({ fetch: app.fetch, websocket: { server: wss } })"
              },
              {
                "label": "Socket.IO",
                "language": "ts",
                "code": "// api/socket-io.ts\nimport http from 'node:http'\nimport { Server } from 'socket.io'\n\nconst server = http.createServer()\n// The function's own path: Socket.IO's default, /socket.io, doesn't reach it\nconst io = new Server(server, { path: '/api/socket-io', addTrailingSlash: false })\n\nio.on('connection', (socket) => {\n  socket.on('message', (data) => socket.send(data))\n})\n\nexport default server"
              }
            ]
          },
          {
            "type": "p",
            "text": "Give Socket.IO the function’s own path, on the server and in the client: a path below a function’s file, such as Socket.IO’s default `/socket.io` after it, doesn’t reach the function. An app that listens on its own port keeps the default. Socket.IO clients must use the `websocket` transport, as on Vercel. Socket.IO starts with long polling unless told otherwise, and polling sends each request to whichever instance is free, while an instance knows only its own clients."
          },
          {
            "type": "code",
            "language": "ts",
            "code": "import { io } from 'socket.io-client'\n\nconst socket = io('https://your-domain.com', {\n  // The same path as the server's\n  path: '/api/socket-io',\n  addTrailingSlash: false,\n  transports: ['websocket'],\n})"
          }
        ]
      },
      {
        "id": "nextjs",
        "title": "Next.js",
        "blocks": [
          {
            "type": "p",
            "text": "Next.js has no API of its own for upgrades. In a route handler, use `upgradeWebSocket()` from `@vercel/functions` 3.10 or newer, as you would on Vercel."
          },
          {
            "type": "code",
            "language": "ts",
            "code": "// app/api/ws/route.ts\nimport { upgradeWebSocket, type WebSocketData } from '@vercel/functions'\n\nexport async function GET() {\n  return upgradeWebSocket((ws) => {\n    ws.on('message', (data: WebSocketData) => ws.send(data))\n  })\n}"
          }
        ]
      },
      {
        "id": "python",
        "title": "Python",
        "blocks": [
          {
            "type": "p",
            "text": "ASGI apps, such as FastAPI and Starlette, accept sockets with no changes. An app that runs its own server, such as uvicorn, needs a WebSocket package for it: `uvicorn[standard]` includes one."
          },
          {
            "type": "code",
            "language": "python",
            "code": "import fastapi\n\napp = fastapi.FastAPI()\n\n@app.websocket(\"/api/ws\")\nasync def websocket_endpoint(websocket: fastapi.WebSocket):\n    await websocket.accept()\n    try:\n        while True:\n            data = await websocket.receive_text()\n            await websocket.send_text(data)\n    except fastapi.WebSocketDisconnect:\n        pass"
          },
          {
            "type": "p",
            "text": "WSGI apps, such as Flask with `flask-sock`, can’t accept sockets yet. See [Not supported yet](#not-yet)."
          }
        ]
      },
      {
        "id": "reconnects",
        "title": "Reconnects",
        "blocks": [
          {
            "type": "p",
            "text": "orbit closes a socket with code `1012` (service restart), to the visitor and to your app, when:"
          },
          {
            "type": "list",
            "items": [
              "it reaches its time limit (see [Limits](#limits));",
              "its instance comes to the end of its life;",
              "a router restarts for an update. Sockets then close over 20 seconds, so your visitors don’t all come back at once."
            ]
          },
          {
            "type": "p",
            "text": "Reconnect when a socket closes, and wait a little longer after each failed try:"
          },
          {
            "type": "code",
            "language": "ts",
            "code": "let socket: WebSocket\nlet delay = 1000\n\nfunction connect() {\n  socket = new WebSocket('wss://your-domain.com/api/ws')\n  socket.addEventListener('open', () => {\n    delay = 1000\n  })\n  socket.addEventListener('message', (event) => console.log(event.data))\n  socket.addEventListener('close', () => {\n    setTimeout(connect, delay)\n    delay = Math.min(delay * 2, 30000)\n  })\n}\n\nconnect()"
          },
          {
            "type": "p",
            "text": "After a reconnect, subscribe again to what the client follows and load what it missed."
          },
          {
            "type": "p",
            "text": "When a router already holds all the sockets it can, a new socket gets a `503` with a `Retry-After` header. Sockets already open stay open, and pages are never turned away. In a browser this shows up as a socket that closes before it opens, and the backoff above covers it."
          }
        ]
      },
      {
        "id": "state",
        "title": "Shared state",
        "blocks": [
          {
            "type": "p",
            "text": "Visitors in the same room can be on different instances, and a reconnect can reach another one. Keep rooms, presence and history in a store all instances share, such as Redis:"
          },
          {
            "type": "list",
            "items": [
              "**Chat with history:** append messages to a Redis stream, and on reconnect read from the last one the client saw.",
              "**Broadcasts:** publish to a Redis channel that every instance follows, and send each message to that instance’s own sockets. Socket.IO does this with its Redis adapter.",
              "**Presence:** keep each user’s last heartbeat in a sorted set, and drop the ones that stopped."
            ]
          },
          {
            "type": "p",
            "text": "After a new deployment, open sockets stay on the deployment that accepted them until they close."
          }
        ]
      },
      {
        "id": "limits",
        "title": "Limits",
        "blocks": [
          {
            "type": "p",
            "text": "Review the project’s request timeout and the server’s capacity before accepting long-lived connections. Client code should reconnect with backoff and recover its subscriptions."
          },
          {
            "type": "p",
            "text": "Opening a WebSocket is a request, so firewall rules and rate limits apply to the upgrade. Limit abusive connection attempts with a [rate limit](/docs/firewall#rate-limits) on the upgrade path."
          },
          {
            "type": "p",
            "text": "A slow receiver can apply backpressure. Close unused connections and check [resource monitoring](/docs/logs-and-observability#resources) under sustained load."
          }
        ]
      },
      {
        "id": "not-yet",
        "title": "Not supported yet",
        "blocks": [
          {
            "type": "list",
            "items": [
              "**WSGI apps**, such as Flask with `flask-sock` or Flask-SocketIO. Use an ASGI framework, such as FastAPI or Starlette, for the socket routes.",
              "**Not checked yet:** Bun’s own server, Nitro (and Nuxt) and h3."
            ]
          }
        ]
      }
    ]
  }
]
