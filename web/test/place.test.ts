import assert from 'node:assert/strict'
import { localStoreOrigin } from '../src/server/place.ts'
import { INSTALL } from '../src/lib/place.ts'
import test from 'node:test'

test('the dashboard always uses VPS mode', () => {
  assert.equal(INSTALL, 'server')
})

test('the local SDK accepts the VPS private address and loopback', () => {
  assert.equal(localStoreOrigin('http://198.18.0.1:9003'), 'http://198.18.0.1:9003')
  assert.equal(localStoreOrigin('http://localhost:9003'), 'http://127.0.0.1:9003')
  assert.equal(localStoreOrigin('http://[::1]:9003'), 'http://[::1]:9003')
  for (const address of ['', 'https://s3.amazonaws.com', 'http://127.0.0.1.example.com', 'http://127.0.0.1@not-local.invalid', 'http://key@localhost', 'http://localhost/store', 'http://169.254.169.254', 'file://localhost']) {
    assert.throws(() => localStoreOrigin(address), /local (Orbit VPS store|AWS_ENDPOINT_URL)/)
  }
})
