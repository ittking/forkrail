// What Forkrail Cloud asks of a project's logs on a server that's connected to it (server/cloud-logs.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BadAsk, fitting, fittingLog, read } from '../src/server/cloud-logs.ts'

const known = { id: 'a721cb3d5bb22091', started: 1_798_550_000_000, lines: 0, calls: 0 }

test('each question is read part by part, and the project is never in it', () => {
  assert.deepEqual(read({ want: 'updates', known: [{ ...known, project: 'billing' }], project: 'billing' }), { want: 'updates', known: [known] })
  assert.deepEqual(read({ want: 'request', id: known.id, time: 5, totalMs: 2, project: 'billing' }), { want: 'request', id: known.id, time: 5, totalMs: 2 })
  assert.deepEqual(read({ want: 'lines', from: 1, to: 2, limit: 200, filters: { level: ['error'], q: 'timeout', project: ['billing'], program: ['x'] } }), { want: 'lines', from: 1, to: 2, limit: 200, filters: { level: ['error'], q: 'timeout' } })
  assert.deepEqual(read({ want: 'lines', from: 1, to: 2, limit: 200, beforeUs: 7 }), { want: 'lines', from: 1, to: 2, limit: 200, filters: {}, beforeUs: 7 })
  assert.deepEqual(read({ want: 'stats', from: 0, to: 3_600_000, bucketMs: 60_000, sel: { from: 1, to: 2 } }), { want: 'stats', from: 0, to: 3_600_000, bucketMs: 60_000, filters: {}, sel: { from: 1, to: 2 } })
})

test('anything else is refused before the store is asked', () => {
  const lines = { want: 'lines', from: 1, to: 2, limit: 200 }
  const stats = { want: 'stats', from: 0, to: 3_600_000, bucketMs: 60_000 }
  for (const bad of [
    {},
    { want: 'env' },
    { want: 'updates' },
    { want: 'updates', known: [null] },
    { want: 'updates', known: [{ ...known, id: "x' OR 1" }] },
    { want: 'updates', known: [{ ...known, started: '5' }] },
    { want: 'updates', known: Array.from({ length: 501 }, () => known) },
    { want: 'request', id: known.id, time: 5 },
    { ...lines, limit: 501 },
    { ...lines, to: 0 },
    { ...lines, from: 1.5 },
    { ...lines, filters: { level: ['x'] } },
    { ...lines, filters: { q: ['x'] } },
    { ...stats, bucketMs: 0 },
    { ...stats, bucketMs: 1_000 },
    { ...stats, sel: { from: 2, to: 1 } },
  ]) assert.throws(() => read(bad), BadAsk, JSON.stringify(bad))
})

test('an answer has no more than fits, from the first on', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ at: i, stream: 'stdout' as const, line: 'x'.repeat(70) }))
  const each = JSON.stringify(lines[0]).length
  assert.equal(fitting(lines, each * 4).length, 4)
  assert.equal(fitting(lines).length, 10)
  const log = fittingLog({ id: known.id, appLines: lines, outgoing: [], lateLinesDropped: 0, lateCallsDropped: 2 }, each * 6)
  assert.deepEqual([log.appLines.length, log.outgoing.length, log.lateCallsDropped], [3, 0, 2])
  // What didn't change isn't there.
  assert.deepEqual(fittingLog({ id: 'a' }), { id: 'a' })
})
