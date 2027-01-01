import { useEffect, useState } from 'react'

import { COUNTRIES } from './countries'

const nf = new Intl.NumberFormat('en-US')
const compactNf = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export const num = (n: number) => nf.format(Math.round(n))
export const compact = (n: number) => (n < 10_000 ? nf.format(Math.round(n)) : compactNf.format(n))
export const pct = (n: number, digits = 1) => `${n.toFixed(digits)}%`
/** A rate that may be tiny: 0%, <0.01%, then two decimals. */
export const rate = (n: number) => (n === 0 ? '0%' : n < 0.01 ? '<0.01%' : `${n.toFixed(2)}%`)

/** A duration. Logs keep whole milliseconds, so what took less than one reads as that, not as 0. */
export function ms(n: number) {
  if (n < 1) return '<1 ms'
  if (n < 1000) return `${Math.round(n)} ms`
  if (n < 60_000) return `${(n / 1000).toFixed(n < 10_000 ? 2 : 1)} s`
  return `${Math.floor(n / 60_000)}m ${Math.round((n % 60_000) / 1000)}s`
}

/** `ms` on a chart, whose axis starts at nothing. */
export const msFrom0 = (n: number) => (n === 0 ? '0 ms' : ms(n))

export function bytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

const zhRelative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'always' })
const zhDay = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const zhYear = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
const zhTime = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
const zhCompact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
export const compactFor = (n: number, locale: string) => locale === 'zh-CN' && n >= 10000 ? zhCompact.format(n) : compact(n)

/** How long ago, for a week; past that the date itself ("Nov 2"), with the year when it isn't this one. */
export function ago(t: number, now: number, locale = 'en') {
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (locale === 'zh-CN') {
    if (s < 5) return '刚刚'
    if (s < 60) return zhRelative.format(-s, 'second')
    if (s < 3600) return zhRelative.format(-Math.floor(s / 60), 'minute')
    if (s < 86400) return zhRelative.format(-Math.floor(s / 3600), 'hour')
    if (s < 604800) return zhRelative.format(-Math.floor(s / 86400), 'day')
    return (new Date(t).getUTCFullYear() === new Date(now).getUTCFullYear() ? zhDay : zhYear).format(t)
  }
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  return new Date(t).getUTCFullYear() === new Date(now).getUTCFullYear() ? dayFmt.format(t) : dayYearFmt.format(t)
}

/** How long until `t`: "in 40s", "in 12m", "in 3h 5m", "in 2d 4h"; "now" once it's here. */
export function until(t: number, now: number) {
  const s = Math.round((t - now) / 1000)
  if (s <= 0) return 'now'
  if (s < 60) return `in ${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `in ${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `in ${h}h ${m % 60}m` : `in ${h}h`
  const d = Math.floor(h / 24)
  return h % 24 ? `in ${d}d ${h % 24}h` : `in ${d}d`
}

const localFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
const zoneFmts = new Map<string, Intl.DateTimeFormat>()

/** In the viewer's own time zone ("Sat, Nov 15, 05:00 GMT+1"). Only in the browser: the server's zone isn't theirs. */
export const localTime = (t: number) => localFmt.format(t)

/** In a schedule's time zone ("Mon, Nov 17, 09:30"), the same on server and browser. */
export function zoneTime(t: number, timeZone: string) {
  let f = zoneFmts.get(timeZone)
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone })
    } catch {
      f = dateTimeFmt
    }
    zoneFmts.set(timeZone, f)
  }
  return f.format(t)
}

export function duration(s: number) {
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

const timeFmt = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'UTC' })
const dateTimeFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dayYearFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const hourFmt = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })

/** Times are shown in UTC, like the logs they come from. */
export const clock = (t: number) => timeFmt.format(t)
export const clockMs = (t: number) => `${timeFmt.format(t)}.${String(t % 1000).padStart(3, '0')}`
export const dateTime = (t: number, locale = 'en') => `${(locale === 'zh-CN' ? zhTime : dateTimeFmt).format(t)} UTC`
export const day = (t: number, locale = 'en') => (locale === 'zh-CN' ? zhDay : dayFmt).format(t)
export const hourMin = (t: number) => hourFmt.format(t)

/**
 * "Now", starting from the server's clock so the first render matches, then
 * ticking every `every` ms in the browser.
 */
export function useNow(serverNow: number, every = 1000) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(id)
  }, [every])
  return Math.max(now, serverNow)
}

/** A country's name from its ISO code: the same table on server and browser, so hydration matches. */
export function countryName(code: string) {
  if (!code || code === '-') return 'Unknown'
  return COUNTRIES[code] ?? code
}

export function flag(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return '🌐'
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)))
}

export function metricDuration(seconds: number, language: string) {
  if (language !== 'zh-CN') return duration(seconds)
  const format = (n: number, unit: string) => new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short' }).format(n)
  if (seconds < 60) return format(seconds, 'second')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return format(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? format(hours, 'hour') + format(minutes % 60, 'minute') : format(Math.floor(hours / 24), 'day') + format(hours % 24, 'hour')
}
