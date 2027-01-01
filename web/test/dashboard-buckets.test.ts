import assert from 'node:assert/strict'
import test from 'node:test'
import { deploymentBuckets, windows } from '../src/lib/dashboard-buckets.ts'

for (const range of ['1h', '24h', '7d'] as const) {
  test('dashboard deployment buckets match the traffic window: ' + range, () => {
    const now = 1734123456789
    const { duration, bucket } = windows[range]
    const start = now - (now % bucket) + bucket - duration
    const points = deploymentBuckets(
      [
        { created: start - 1, state: 'ready' },
        { created: start, state: 'ready' },
        { created: start + bucket, state: 'error' },
        { created: now, state: 'canceled' },
        { created: now, state: 'building' },
        { created: now, state: 'queued' },
        { created: now + 1, state: 'ready' },
      ],
      range,
      now,
    )
    assert.equal(points.length, duration / bucket)
    assert.deepEqual(points[0], { t: start, values: [1, 0, 0, 0] })
    assert.deepEqual(points[1].values, [0, 1, 0, 0])
    assert.deepEqual(points.at(-1)?.values, [0, 0, 1, 2])
    assert.ok(deploymentBuckets([], range, now).every((p) => p.values.every((v) => v === 0)))
  })
}
