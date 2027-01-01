export const windows = {
  '1h': { duration: 3600000, bucket: 300000 },
  '24h': { duration: 86400000, bucket: 3600000 },
  '7d': { duration: 604800000, bucket: 21600000 },
}
export type Range = keyof typeof windows
export type Deployment = { created: number; state: string }

export function deploymentBuckets(rows: Deployment[], range: Range, now: number) {
  const { duration, bucket } = windows[range]
  const from = Math.floor(now / bucket) * bucket + bucket - duration
  const points = Array.from({ length: duration / bucket }, (_, i) => ({
    t: from + i * bucket,
    values: [0, 0, 0, 0],
  }))
  for (const { created, state } of rows) {
    const point = points[Math.floor((created - from) / bucket)]
    if (!point || created > now) continue
    const index = state === 'ready' ? 0 : state === 'error' ? 1 : state === 'canceled' ? 2 : 3
    point.values[index]++
  }
  return points
}
