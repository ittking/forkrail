import assert from 'node:assert/strict'
import { test } from 'node:test'

import { diskUseOf, fillingUp } from '../src/lib/backups.ts'

test("a project's disks are found by their names", () => {
  const said = {
    disks: [
      { name: 'shop', gb: 10, used_mb: 9_300, left_mb: 700, fills: 'nearly' as const, larger: 20 },
      { name: 'shop.previews', gb: 2, used_mb: 41, left_mb: 1_900, fills: null, larger: null },
      { name: 'shop-2', gb: 1, used_mb: 1, left_mb: 900, fills: null, larger: 2 },
    ],
    room_gb: 24,
  }
  assert.deepEqual(diskUseOf('shop', said), {
    production: { gb: 10, usedMb: 9_300, leftMb: 700, fills: 'nearly', larger: 20 },
    previews: { gb: 2, usedMb: 41, leftMb: 1_900, fills: null, larger: null },
    roomGb: 24,
  })
  assert.deepEqual(diskUseOf('api', said), { production: null, previews: null, roomGb: 24 })
  // A server from before 0.5.1 says less.
  assert.deepEqual(diskUseOf('old', { disks: [{ name: 'old', gb: 1, used_mb: 1_000 }] }), { production: { gb: 1, usedMb: 1_000, leftMb: 24, fills: null, larger: null }, previews: null, roomGb: null })
})

test('a disk that fills up says what to do', () => {
  const disk = { gb: 10, usedMb: 9_300, leftMb: 700, fills: 'nearly' as const, larger: 20 }
  assert.equal(fillingUp(null), null)
  assert.equal(fillingUp({ ...disk, fills: null }), null)
  assert.deepEqual(fillingUp(disk), { full: false, title: 'The disk is nearly full', body: '700 MB of its 10 GB is left. Once it’s full, the app can’t save new files.' })
  const full = fillingUp({ ...disk, leftMb: 3, fills: 'full', larger: null })!
  assert.ok(full.full && full.body.startsWith('The app can’t save new files any more: 3 MB of its 10 GB is left. The server’s own disk has no room'), full.body)
})
