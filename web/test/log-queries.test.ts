// `forkrail logs` asks how many lines each request wrote (server/log-queries.ts): all the ids of one answer in one parameter.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BadQuery, MAX_LIMIT, run } from '../src/server/log-queries.ts'

test('the request ids of the longest answer fit one ClickHouse parameter', () => {
  // As `query` writes them in the address; a router's id is 16 hex digits.
  const ids = Array.from({ length: MAX_LIMIT }, (_, i) => `'${i.toString(16).padStart(16, '0')}'`)
  const sent = String(new URLSearchParams({ v: `[${ids.join(',')}]` })).length - 'v='.length
  // ClickHouse's http_max_field_value_size: over it, "Field value too long".
  assert.ok(sent <= 128 * 1024, `${sent} bytes`)
})

test('more rows than that are refused before the store is asked, with what to do instead', async () => {
  const refused = (e: unknown) => e instanceof BadQuery && /^at most 5000 rows at once.*--since and --until/.test(e.message)
  await assert.rejects(run('shop', 'requests', { since: '0', until: '1', lo: '0', hi: '999', path: '', host: '', limit: '10000' }), refused)
  await assert.rejects(run('shop', 'lines', { since: '0', until: '1', search: '', level: '', limit: '5001' }), refused)
})
