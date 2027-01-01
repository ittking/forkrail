import assert from 'node:assert/strict'
import { test } from 'node:test'

import './as-built.ts'

import { freeName } from '../src/lib/git.ts'
import { serverUsageDays } from '../src/lib/server-usage.ts'
import { room, serverNow, serverUsage } from '../src/server/this-server-sample.ts'

const { isNotifyType, isRetiredBillingNotice, isRetiredBillingWebhookEvent, checkWebhookInput, WEBHOOK_EVENTS } = await import('../src/lib/notify.ts')

const { infrastructure, team } = await import('../src/lib/data/fixtures.ts')

const now = Date.UTC(2027, 0, 2)

test('VPS usage clamps its history window', () => {
  assert.equal(serverUsageDays(-1), 1)
  assert.equal(serverUsageDays(7), 7)
  assert.equal(serverUsageDays(30), 30)
  assert.equal(serverUsageDays(100), 30)
  assert.equal(serverUsageDays(undefined), 30)
})

test('VPS usage retains host, disk, traffic and project resources without costs', () => {
  const host = serverNow(now)
  assert.equal(host.cpu.length, 60)
  assert.ok(host.memUsed <= host.memTotal)
  assert.ok(host.diskUsed <= host.diskTotal)
  assert.ok(room.logs > 0)
  const daily = serverUsage(now, 1)
  const weekly = serverUsage(now, 7)
  assert.equal(weekly.from, now - 7 * 86_400_000)
  assert.equal(weekly.projects[0].requests, daily.projects[0].requests * 7)
  assert.deepEqual(Object.keys(weekly.projects[0]).sort(), ['bytesIn', 'bytesOut', 'cpuS', 'memMb', 'openS', 'project', 'requests'])
})

test('the infrastructure fixture exposes VPS metrics, certificates and team identity', () => {
  const current = infrastructure(now)
  assert.deepEqual(Object.keys(current).sort(), ['analytics', 'certificates', 'routers'])
  assert.equal(current.routers.length, 1)
  const [vps] = current.routers
  assert.equal(vps.series.length, 60)
  assert.deepEqual(Object.keys(vps.series[0]).sort(), ['cpu', 't'])
  assert.ok(vps.tcpConnections > 0)
  assert.ok(vps.diskPct > 0 && vps.netOutMbps > 0)
  assert.ok(current.analytics.ok && current.analytics.totalRows > 0)
  assert.ok(current.certificates.some((cert) => cert.name === '*.apps.oopc.cc'))
  assert.deepEqual(team().hosting, { kind: 'server' })
  assert.equal(team().slug, 'acme')
})

test('billing notifications are no longer configurable but resource alerts remain', () => {
  for (const kind of ['budget_reached', 'budget_raised', 'spend_fast', 'spend_blind', 'project_paused']) {
    assert.equal(isRetiredBillingNotice(kind), true)
    assert.equal(isNotifyType(kind), false)
  }
  assert.ok(WEBHOOK_EVENTS.some(({ value }) => value === 'server.disk.low'))
  assert.ok(WEBHOOK_EVENTS.every(({ value }) => !/^(budget|spend)\./.test(value)))
  for (const kind of ['server_full', 'app_disk_full', 'backup_failed', 'app_busy']) {
    assert.equal(isRetiredBillingNotice(kind), false)
    assert.equal(isNotifyType(kind), true)
  }
})

test('retired webhook events are recognized and cannot be selected again', () => {
  const url = 'https://hooks.example.org/events'
  for (const event of ['budget.reached', 'budget.raised', 'spend.paused', 'spend.fast']) {
    assert.equal(isRetiredBillingWebhookEvent(event), true)
    assert.throws(() => checkWebhookInput({ url, events: ['server.disk.low', event], projects: 'all' }), /Choose at least one event/)
  }
  assert.equal(isRetiredBillingWebhookEvent('server.disk.low'), false)
  assert.deepEqual(checkWebhookInput({ url, events: ['server.disk.low'], projects: 'all' }).events, ['server.disk.low'])
})

test('a free name for a new project', () => {
  assert.equal(freeName('shop', []), 'shop')
  assert.equal(freeName('shop', ['shop', 'shop-2']), 'shop-3')
  assert.equal(freeName('dashboard', []), 'dashboard-app', "one kept for the install's own addresses is never filled in")
  assert.equal(freeName('dashboard', ['dashboard-app']), 'dashboard-app-2')
})

test('the retired spend endpoint returns 404', async () => {

  const { handle } = await import('../src/server/api-v1.ts')
  const response = await handle(new Request('http://localhost/api/v1/spend', { method: 'POST' }), 'spend')
  assert.equal(response.status, 404)
  assert.match((await response.json()).error, /no POST \/spend/)
})
