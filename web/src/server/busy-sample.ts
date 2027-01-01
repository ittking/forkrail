/*
 * What an app gets in busy times, and the builds at once, with FORKRAIL_DATA=sample: kept in this
 * server's memory, so the cards can be tried.
 */

import { type Builds, type Busy, busyOf } from '../lib/busy.ts'
import { need } from './auth.ts'

const asked = new Map<string, Busy>([['search', { priority: 'high', waitS: 10, overflow: 'https://search.example.com' }]])

export const busySample = (project: string): Busy => asked.get(project) ?? busyOf(undefined)
export const setBusySample = (project: string, change: Partial<Busy>) => void asked.set(project, { ...busySample(project), ...change })

let atOnce: number | null = null

export async function builds(): Promise<Builds> {
  await need('viewer')
  return { atOnce, most: 2, processors: 4, memoryGb: 8, running: 1, waiting: 0 }
}

export async function buildsAtOnce(n: number | null): Promise<Builds> {
  await need('owner')
  atOnce = n
  return builds()
}
