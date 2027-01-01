import assert from 'node:assert/strict'
import test from 'node:test'

const place = '../src/lib/place.ts'

/* The same page code runs on AWS and on a server of one's own; only what it says differs. */
test('pages speak of functions on AWS, and of an app on a server', async () => {
  delete process.env.FORKRAIL_SERVER
  const aws = await import(`${place}?aws`)
  assert.equal(aws.onServer, false)
  assert.equal(aws.say('Functions', 'App'), 'Functions')
  process.env.FORKRAIL_SERVER = '1'
  const server = await import(`${place}?server`)
  delete process.env.FORKRAIL_SERVER
  assert.equal(server.onServer, true)
  assert.equal(server.say('Functions', 'App'), 'App')
})
