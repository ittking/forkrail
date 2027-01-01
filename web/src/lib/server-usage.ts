/** Files traffic is grouped separately from project usage. */
export const FILES_USAGE_PROJECT = 'files:'

export function serverUsageDays(value: unknown): number {
  return Math.min(30, Math.max(1, Math.round(Number(value)) || 30))
}
