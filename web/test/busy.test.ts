import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildChoices, buildsOf, busyOf, checkBusy, siteOf } from '../src/lib/busy.ts'

test('a project that says nothing has the defaults, and a newer word is one', () => {
  assert.deepEqual(busyOf(undefined), { priority: 'normal', waitS: 10, overflow: null })
  assert.deepEqual(busyOf({ priority: 'high', wait_s: 0, overflow: 'https://shop.example.com' }), { priority: 'high', waitS: 0, overflow: 'https://shop.example.com' })
  assert.deepEqual(busyOf({ priority: 'urgent', wait_s: 900, overflow: 'busy' }), { priority: 'normal', waitS: 60, overflow: null })
})

test('what is sent is checked, and what is left out stays out', () => {
  assert.equal(checkBusy(undefined), undefined)
  assert.deepEqual(checkBusy({ waitS: 0, more: 1 }), { waitS: 0 })
  assert.deepEqual(checkBusy({ overflow: null }), { overflow: null })
  assert.deepEqual(checkBusy({ overflow: 'shop.example.com' }), { overflow: 'https://shop.example.com' })
  for (const wrong of [{ priority: 'top' }, { waitS: 61 }, { waitS: 1.5 }, { waitS: '5' }, { overflow: 'on' }, { overflow: true }]) assert.throws(() => checkBusy(wrong))
})

// The same as `address` in crates/common/src/busy.rs.
test('another address is a whole site', () => {
  for (const [said, kept] of [
    ['https://shop.example.com/', 'https://shop.example.com'],
    [' Shop.Example.com', 'https://shop.example.com'],
    ['http://203.0.113.7:8080', 'http://203.0.113.7:8080'],
    ['https://shop.example.com:443', 'https://shop.example.com'],
    ['http://[2001:db8::1]:80/', 'http://[2001:db8::1]'],
  ]) assert.equal(siteOf(said), kept)
  for (const no of ['', 'busy', 'localhost:3000', 'ftp://a.com', 'https://a.com/shop', 'https://a.com?x', 'https://me:pw@a.com', 'https://a.com:99999', 'https://a b.com']) assert.equal(siteOf(no), null, no)
})

test('builds at once, as the server says them', () => {
  const b = buildsOf({ at_once: null, most: 2, processors: 4, memory_gb: 8, running: [{ deployment: 'ab12', project: 'shop' }], waiting: 3 })
  assert.deepEqual(b, { atOnce: null, most: 2, processors: 4, memoryGb: 8, running: 1, waiting: 3 })
  assert.deepEqual(buildChoices(b), [1, 2, 3, 4])
  assert.deepEqual(buildChoices({ most: 1, atOnce: 12 }), [1, 2, 3, 4, 12])
  assert.equal(buildChoices({ most: 32, atOnce: null }).length, 32)
})
