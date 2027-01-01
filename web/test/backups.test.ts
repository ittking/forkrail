import assert from 'node:assert/strict'
import { test } from 'node:test'

import { backupTime, checkPlace } from '../src/lib/backups.ts'

const good = { endpoint: ' acme.r2.cloudflarestorage.com/ ', region: '', bucket: 's3://backups', folder: '/servers/', keyId: 'AK', key: 'secret' }

test('a place is trimmed, and gets its https', () => {
  assert.deepEqual(checkPlace(good), { endpoint: 'https://acme.r2.cloudflarestorage.com', region: '', bucket: 'backups', folder: 'servers', keyId: 'AK', key: 'secret' })
  assert.equal(checkPlace({ ...good, endpoint: '' }).endpoint, '')
  assert.equal(checkPlace({ ...good, endpoint: 'http://10.0.0.5:9000' }).endpoint, 'http://10.0.0.5:9000')
})

test('what is wrong with a place is said', () => {
  for (const [change, why] of [
    [{ endpoint: 'https://s3.example.com/backups' }, /bucket has a field/],
    [{ endpoint: 'ftp://example.com' }, /https/],
    [{ bucket: '' }, /bucket/],
    [{ bucket: 'a/b' }, /bucket/],
    [{ folder: 'a b' }, /folder/],
    [{ keyId: '' }, /ID/],
    [{ key: ' ' }, /secret/],
  ] as const) assert.throws(() => checkPlace({ ...good, ...change }), why)
  assert.throws(() => checkPlace(null))
})

test("a backup's name has its time", () => {
  assert.equal(backupTime('2026-12-27T02-40-07Z'), Date.UTC(2026, 11, 27, 2, 40, 7))
  assert.equal(backupTime('nonsense'), null)
})
