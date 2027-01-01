/*
 * The coding agents the dashboard offers to set up (New project, and Team settings → Agents & CLI),
 * and how each adds orbit's MCP server: `orbit mcp`, the CLI's, signed in as the person with
 * `loginLine`. The first six (`SHOWN`) are on the page, a click copying the line that adds it; the
 * rest are behind "more". Chat apps have no CLI: they add the dashboard's own MCP server
 * (`remoteOf`, server/mcp/), which is at this install's address, so the list is made for one
 * (`agentsFor`). Their logos are in components/agent-logos/ (README there).
 */

import amp from '../components/agent-logos/amp-color.svg?raw'
import antigravity from '../components/agent-logos/antigravity-color.svg?raw'
import claude from '../components/agent-logos/claudecode-color.svg?raw'
import claudeChat from '../components/agent-logos/claude-color.svg?raw'
import cline from '../components/agent-logos/cline.svg?raw'
import codex from '../components/agent-logos/codex-color.svg?raw'
import cursor from '../components/agent-logos/cursor.svg?raw'
import gemini from '../components/agent-logos/geminicli-color.svg?raw'
import copilot from '../components/agent-logos/githubcopilot.svg?raw'
import kiro from '../components/agent-logos/kiro-color.svg?raw'
import opencode from '../components/agent-logos/opencode.svg?raw'
import pi from '../components/agent-logos/pi.svg?raw'
import windsurf from '../components/agent-logos/windsurf.svg?raw'

/** The MCP server of the dashboard at `dashboard` (its origin), for chat apps that sign in to it (server/mcp/server.ts). */
export const remoteOf = (dashboard: string) => `${dashboard}/mcp`

/** Signs a terminal, and the agents that run the CLI on it, in to the dashboard at `dashboard`. */
export const loginLine = (dashboard: string) => `orbit login ${dashboard}`

/** The server, as the agents' JSON files name one. */
export const SERVER = { command: 'orbit', args: ['mcp'] }

/** As a config file holds it, with short arrays on one line. */
const json = (wrapper: (server: typeof SERVER) => unknown) =>
  JSON.stringify(wrapper(SERVER), null, 2).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s+/).join(', ')}]`)
const MCP_SERVERS = json((s) => ({ mcpServers: { orbit: s } }))

export type Step = { text: string; code?: string }

export type Agent = {
  id: string
  name: string
  /** Its logo's SVG; none draws its initials. */
  logo?: string
  /** What a click copies: the one line that adds orbit, or the JSON to paste. */
  copy: string
  /** What the click says it copied. */
  copied: string
  /** A link that adds it in the agent itself, opened by the click too. */
  open?: string
  /** The whole setup, for the page that shows it step by step. */
  steps: Step[]
}

/** Cursor's own install link: the server's entry, as base64 JSON. */
function cursorLink(): string {
  const config = typeof btoa === 'function' ? btoa(JSON.stringify(SERVER)) : Buffer.from(JSON.stringify(SERVER)).toString('base64')
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=orbit&config=${encodeURIComponent(config)}`
}

/** The entry for chat apps, which Agents & CLI gives a card of their own. */
export const CHAT_APPS = 'chat-apps'

/** The agents, for the dashboard at `dashboard` (its origin, like https://dashboard.example.com). */
export const agentsFor = (dashboard: string): Agent[] => [
  {
    id: 'claude-code',
    name: 'Claude Code',
    logo: claude,
    copy: 'claude mcp add orbit --scope user -- orbit mcp',
    copied: 'the command that adds orbit to Claude Code',
    steps: [
      { text: 'Add the server, for every project:', code: 'claude mcp add orbit --scope user -- orbit mcp' },
      { text: 'Or install the plugin, which adds skills and /orbit commands too:', code: '/plugin marketplace add ittking/orbit\n/plugin install orbit@orbit' },
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    logo: codex,
    copy: 'codex mcp add orbit -- orbit mcp',
    copied: 'the command that adds orbit to Codex',
    steps: [
      { text: 'Add the server:', code: 'codex mcp add orbit -- orbit mcp' },
      { text: 'Or add the plugin, with its skills, and install it from /plugins:', code: 'codex plugin marketplace add ittking/orbit' },
    ],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    logo: cursor,
    copy: json((s) => ({ mcpServers: { orbit: s } })),
    copied: 'the JSON for ~/.cursor/mcp.json, and asked Cursor to add it',
    open: cursorLink(),
    steps: [
      { text: 'Add to Cursor opens Cursor, which asks to add orbit. Or put this in ~/.cursor/mcp.json:', code: MCP_SERVERS },
    ],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    logo: opencode,
    copy: 'opencode mcp add orbit --global -- orbit mcp',
    copied: 'the command that adds orbit to OpenCode',
    steps: [
      { text: 'Add the server, for every project:', code: 'opencode mcp add orbit --global -- orbit mcp' },
      { text: 'Or in opencode.json:', code: json((s) => ({ mcp: { servers: { orbit: { type: 'local', command: [s.command, ...s.args] } } } })) },
    ],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    logo: antigravity,
    copy: 'agy mcp add orbit -- orbit mcp',
    copied: 'the command that adds orbit to Antigravity',
    steps: [
      { text: 'Add the server from a terminal:', code: 'agy mcp add orbit -- orbit mcp' },
      { text: 'Or in the editor: the agent panel’s … menu → MCP Servers → Manage MCP Servers → View raw config, and add:', code: MCP_SERVERS },
    ],
  },
  {
    id: 'pi',
    name: 'Pi',
    logo: pi,
    copy: 'pi install npm:pi-mcp-adapter',
    copied: 'the command that gives Pi MCP servers; then add orbit to ~/.config/mcp/mcp.json',
    steps: [
      { text: 'Pi reaches MCP servers through an adapter. Install it, then restart Pi:', code: 'pi install npm:pi-mcp-adapter' },
      { text: 'Add orbit to ~/.config/mcp/mcp.json (or .mcp.json in the project):', code: MCP_SERVERS },
    ],
  },
  {
    // The dashboard's own MCP server, signed in with OAuth (server/mcp/): no CLI on the machine.
    id: CHAT_APPS,
    name: 'Claude and ChatGPT chats',
    logo: claudeChat,
    copy: remoteOf(dashboard),
    copied: 'the MCP server’s address to add as a connector',
    steps: [
      { text: 'In Claude (claude.ai or the desktop app) or ChatGPT, add a custom connector with this address. Any app that connects to remote MCP servers with a sign-in works the same way:', code: remoteOf(dashboard) },
      { text: 'The app opens this dashboard: approve it there. It deploys files it sends (up to 3 MB) or one of the templates, as a preview unless you ask for production. For a bigger project, use your terminal.' },
      { text: 'Claude Code can use it without the CLI too:', code: `claude mcp add --transport http orbit ${remoteOf(dashboard)}` },
    ],
  },
  {
    id: 'cline',
    name: 'Cline',
    logo: cline,
    copy: 'cline mcp add orbit --yes -- orbit mcp',
    copied: 'the command that adds orbit to Cline',
    steps: [
      { text: 'From the Cline CLI:', code: 'cline mcp add orbit --yes -- orbit mcp' },
      { text: 'In the editor: the MCP Servers icon → Configure → Configure MCP Servers, and add:', code: MCP_SERVERS },
    ],
  },
  {
    id: 'kiro',
    name: 'Kiro',
    logo: kiro,
    copy: MCP_SERVERS,
    copied: 'the JSON for ~/.kiro/settings/mcp.json',
    steps: [{ text: 'Add this to ~/.kiro/settings/mcp.json (every workspace) or .kiro/settings/mcp.json (this one). Kiro connects when the file is saved.', code: MCP_SERVERS }],
  },
  {
    id: 'amp',
    name: 'Amp',
    logo: amp,
    copy: json((s) => ({ 'amp.mcpServers': { orbit: s } })),
    copied: 'the JSON for Amp’s settings.json',
    steps: [
      {
        text: 'Add this to Amp’s settings: ~/.config/amp/settings.json on macOS and Linux, %APPDATA%\\amp\\settings.json on Windows.',
        code: json((s) => ({ 'amp.mcpServers': { orbit: s } })),
      },
    ],
  },
  {
    id: 't3-code',
    name: 'T3 Code',
    copy: 'codex mcp add orbit -- orbit mcp',
    copied: 'the Codex command: T3 Code’s Codex sessions use it',
    steps: [
      { text: 'T3 Code runs Codex, Claude Code or OpenCode, and they bring their own servers. Add orbit to the one you use there:', code: 'codex mcp add orbit -- orbit mcp' },
      { text: 'Or in T3 Code’s MCP settings, add a server with the command orbit and the argument mcp.' },
    ],
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    logo: gemini,
    copy: 'gemini mcp add --scope user orbit orbit mcp',
    copied: 'the command that adds orbit to Gemini CLI',
    steps: [{ text: 'Add the server, for every project:', code: 'gemini mcp add --scope user orbit orbit mcp' }],
  },
  {
    id: 'vscode',
    name: 'VS Code',
    logo: copilot,
    copy: `code --add-mcp '${JSON.stringify({ name: 'orbit', ...SERVER })}'`,
    copied: 'the command that adds orbit to VS Code’s agent mode',
    steps: [{ text: 'For GitHub Copilot’s agent mode:', code: `code --add-mcp '${JSON.stringify({ name: 'orbit', ...SERVER })}'` }],
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    logo: windsurf,
    copy: MCP_SERVERS,
    copied: 'the JSON for ~/.codeium/windsurf/mcp_config.json',
    steps: [{ text: 'Add this to ~/.codeium/windsurf/mcp_config.json:', code: MCP_SERVERS }],
  },
]

/** On the page itself: the rest are behind "more". */
export const SHOWN = ['claude-code', 'codex', 'cursor', 'opencode', 'antigravity', 'pi']

/** Any other agent that speaks MCP. */
export const ANY_OTHER: Step = { text: 'Any other agent that speaks MCP: a local (stdio) server with the command orbit and the argument mcp. In JSON:', code: MCP_SERVERS }
