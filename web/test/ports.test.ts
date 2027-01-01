import assert from 'node:assert/strict'
import { test } from 'node:test'

import { named, reached } from '../src/lib/ports.ts'

const table = { address: '203.0.113.7', ports: { 'shop.orbit.internal': 5001, 'orbit-web.apps.example.com': 4747 } }

test("a server's host without a domain is known by its address and port, both ways", () => {
  assert.equal(reached(table, 'shop.orbit.internal'), '203.0.113.7:5001')
  assert.equal(named(table, '203.0.113.7:5001'), 'shop.orbit.internal')
})

test('any other host stays what it is', () => {
  for (const host of ['shop.example.com', 'gone.orbit.internal', 'orbit-web.apps.example.com']) assert.equal(reached(table, host), host)
  for (const address of ['shop.example.com', 'shop.orbit.internal', '203.0.113.7:5002', '203.0.113.70:5001', '203.0.113.7']) assert.equal(named(table, address), address)
  assert.equal(named({}, '203.0.113.7:5001'), '203.0.113.7:5001')
})
