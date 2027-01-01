import assert from 'node:assert/strict'
import { test } from 'node:test'
import './as-built.ts'
import './memory-table.ts'

process.env.ORBIT_PUBLIC_ORIGIN = 'https://public.example.net'
process.env.ORBIT_CONSOLE_ORIGIN = 'https://console.example.net'
process.env.ORBIT_APPS_DOMAIN = 'apps.oopc.cc'
process.env.ORBIT_AUTH = 'sample'
process.env.ORBIT_DATA = 'sample'
const { gate } = await import('../src/server/auth.ts')
const { issuerOf, resourceMetadata } = await import('../src/server/mcp/oauth.ts')

test('the public host sends page visits to the console without a GitHub App', async () => {
  const ask = (url: string, method = 'GET') => {
    const request = new Request(url, { method })
    return gate(request, new URL(url).pathname, 'router')
  }
  const signIn = await ask('https://public.example.net/sign-in?next=%2Fprojects')
  assert.equal(signIn?.status, 308)
  assert.equal(signIn?.headers.get('location'), 'https://console.example.net/sign-in?next=%2Fprojects')
  assert.equal(await ask('https://public.example.net/install'), null)
  assert.equal(await ask('https://public.example.net/server'), null)
  for (const path of ['/auth/github/callback', '/api/github/webhook', '/mcp', '/install.ps1', '/download/mac']) {
    assert.equal((await ask('https://public.example.net' + path))?.status, 404, path)
  }
  assert.equal((await ask('https://apps.oopc.cc/sign-in'))?.status, 404)
  assert.equal(await ask('https://console.example.net/sign-in'), null)
  const markdown = await ask('https://console.example.net/docs/server.md?format=1')
  assert.equal(markdown?.headers.get('location'), 'https://public.example.net/docs/server.md?format=1')
  const llms = await ask('https://public.example.net/llms.txt')
  assert.match(await llms!.text(), /curl -fsSL https:\/\/public\.example\.net\/server \| sudo sh/)
  assert.equal(issuerOf(new Request('https://internal.example.com/mcp')), 'https://console.example.net')
  assert.equal(resourceMetadata('https://console.example.net').resource_documentation, 'https://public.example.net/docs/agents')
})
