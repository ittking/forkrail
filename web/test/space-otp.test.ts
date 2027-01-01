import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { beforeEach, test } from 'node:test'
import { next, rows, seed, under } from './memory-table.ts'

const { consumeCode, issueCode, revokeCode } = await import('../src/server/space-otp.ts')

const EMAIL = 'ada@example.test'
const IP = '203.0.113.42'
const MINUTE = 60_000
const EPOCH = 1_800_000_000_000
const invalid = { message: 'invalid_code' }
const limited = { message: 'rate_limited' }

const wrong = (code: string) => (code === '000000' ? '000001' : '000000')
const otpRows = () => under('space-otp#')
const emailRecord = () => otpRows().find((item) => item.sk === 'email')!

beforeEach(() => {
  rows.clear()
  next.transaction = null
  next.fail = null
})

test('issues six digits and stores only keyed digests and rate metadata', async () => {
  const code = await issueCode(EMAIL, IP)
  assert.match(code, /^[0-9]{6}$/)
  const item = emailRecord()
  assert.match(item.digest, /^[0-9a-f]{64}$/)
  assert.notEqual(item.digest, createHash('sha256').update(code).digest('hex'))
  const values = JSON.stringify(otpRows())
  assert.ok(!values.includes(EMAIL))
  assert.ok(!values.includes(IP))
  assert.ok(!values.includes(JSON.stringify(code)))
  assert.ok(item.expires > Date.now())
  await assert.rejects(consumeCode('other@example.test', code), invalid)
  await assert.rejects(consumeCode(EMAIL, code + '\n'), invalid)
  await consumeCode(EMAIL, code)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
})

test('only one concurrent verification can consume a code', async () => {
  const code = await issueCode(EMAIL, IP)
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => consumeCode(EMAIL, code)))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  for (const result of results) {
    if (result.status === 'rejected') assert.equal(result.reason.message, 'invalid_code')
  }
})

test('parallel wrong guesses lock the code and resend until expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  const code = await issueCode(EMAIL, IP)
  await Promise.all(Array.from({ length: 15 }, () => assert.rejects(consumeCode(EMAIL, wrong(code)), invalid)))
  assert.equal(emailRecord().attempts, 5)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
  t.mock.timers.tick(MINUTE)
  await assert.rejects(issueCode(EMAIL, IP), limited)
  t.mock.timers.tick(9 * MINUTE)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
  const fresh = await issueCode(EMAIL, IP)
  assert.notEqual(fresh, code)
  await consumeCode(EMAIL, fresh)
})

test('expiry is enforced when the storage TTL has not removed the item', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  const code = await issueCode(EMAIL, IP)
  t.mock.timers.tick(10 * MINUTE)
  assert.ok(emailRecord().digest)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
})

test('resend replaces the old code and a late revocation cannot remove the new one', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  const old = await issueCode(EMAIL, IP)
  await assert.rejects(issueCode(EMAIL, '203.0.113.43'), limited)
  t.mock.timers.tick(MINUTE)
  const fresh = await issueCode(EMAIL, IP)
  assert.notEqual(fresh, old)
  await revokeCode(EMAIL, old)
  await assert.rejects(consumeCode(EMAIL, old), invalid)
  await consumeCode(EMAIL, fresh)
})

test('failed delivery invalidates the current code without refunding quotas', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  const code = await issueCode(EMAIL, IP)
  await revokeCode(EMAIL, code)
  await revokeCode(EMAIL, code)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
  await assert.rejects(issueCode(EMAIL, IP), limited)
  assert.equal(emailRecord().sends.length, 1)
  assert.equal(otpRows().find((item) => item.sk === 'ip')?.requests.length, 1)
})

test('the rolling email limit is shared across IPs and cannot be reset by resending', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  for (let i = 0; i < 5; i++) {
    const code = await issueCode(EMAIL, `203.0.113.${i + 1}`)
    await consumeCode(EMAIL, code)
    t.mock.timers.tick(MINUTE)
  }
  t.mock.timers.tick(55 * MINUTE - 1)
  await assert.rejects(issueCode(EMAIL, IP), limited)
  t.mock.timers.tick(1)
  await issueCode(EMAIL, IP)
})

test('IPv4 and mapped IPv6 share the IP limit; a rejected issuance leaves the email free', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  for (let i = 0; i < 20; i++) {
    const from = [IP, `::ffff:${IP}`, '::ffff:cb00:712a'][i % 3]
    await issueCode(`person${i}@example.test`, from)
  }
  await assert.rejects(issueCode(EMAIL, IP), limited)
  await issueCode(EMAIL, '203.0.113.43')
  t.mock.timers.tick(60 * MINUTE)
  await issueCode('person0@example.test', IP)
})

test('IPv6 addresses in the same /64 share one IP limit', async () => {
  for (let i = 0; i < 20; i++) {
    await issueCode(`person${i}@example.test`, `2001:db8:0:1::${(i + 1).toString(16)}`)
  }
  await assert.rejects(issueCode(EMAIL, '2001:0db8:0000:0001:ffff::'), limited)
  await issueCode(EMAIL, '2001:db8:0:2::1')
})

test('parallel issuance for the same email reserves both quotas only once', async () => {
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => issueCode(EMAIL, `203.0.113.${i + 1}`)))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  for (const result of results) {
    if (result.status === 'rejected') assert.equal(result.reason.message, 'rate_limited')
  }
  assert.equal(otpRows().filter((row) => row.sk === 'ip').length, 1)
  assert.equal(emailRecord().sends.length, 1)
})

test('concurrent requests cannot exceed the IP limit at its boundary', async () => {
  for (let i = 0; i < 19; i++) await issueCode(`person${i}@example.test`, IP)
  const requests = Array.from({ length: 8 }, (_, i) => `race${i}@example.test`)
  const results = await Promise.allSettled(requests.map((email) => issueCode(email, IP)))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const rejected = results.findIndex((result) => result.status === 'rejected')
  assert.notEqual(rejected, -1)
  for (const result of results) {
    if (result.status === 'rejected') assert.equal(result.reason.message, 'rate_limited')
  }
  await issueCode(requests[rejected], '203.0.113.43')
})

test('a concurrent final guess prevents issuance from replacing a locked code', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: EPOCH })
  const code = await issueCode(EMAIL, IP)
  t.mock.timers.tick(MINUTE)
  next.transaction = () => {
    const row = emailRecord()
    seed({ ...row, pk: row.pk, sk: row.sk, attempts: 5 })
  }
  await assert.rejects(issueCode(EMAIL, '203.0.113.43'), limited)
  assert.equal(emailRecord().sends.length, 1)
  assert.equal(otpRows().filter((row) => row.sk === 'ip').length, 1)
  await assert.rejects(consumeCode(EMAIL, code), invalid)
})

test('storage failures prevent issuing or consuming a code', async () => {
  const code = await issueCode(EMAIL, IP)
  next.fail = 'store offline'
  await assert.rejects(issueCode('other@example.test', IP), { message: 'store offline' })
  await assert.rejects(consumeCode(EMAIL, code), { message: 'store offline' })
  next.fail = null
  await consumeCode(EMAIL, code)
})
