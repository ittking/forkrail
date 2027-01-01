/*
 * Postgres, Redis and SQLite on the Storage page: making one at a partner, in
 * your own account there, or adding any other by its connection string; one
 * database's page (how to use it, the projects it's connected to, its
 * settings); and Settings → Integrations, the partner accounts linked to make
 * them in. Connect writes the env vars Vercel's integrations write.
 */

import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { type ReactNode, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { useQuery } from '#/lib/react-query'
import { ArrowLeft, Check, ChevronRight, Database as DatabaseIcon, ExternalLink, KeyRound, Plus, Server } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable, PageHeader, Panel, PanelHeader, Segmented, Tag } from '#/components/common'
import { ProjectName, useProjectTitles } from '#/components/project-name'
import { SettingCard } from '#/components/settings'
import { CodeTabs, Detail, Step, StoreStatus, StoreTabs, storeLabel } from '#/components/storage-ui'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Switch } from '#/components/ui/switch'
import { askDatabases, q } from '#/lib/api'
import { ago, bytes, num, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'

import neonLogo from './databases-logos/neon.svg?raw'
import prismaLogo from './databases-logos/prisma.svg?raw'
import supabaseLogo from './databases-logos/supabase.svg?raw'
import tursoLogo from './databases-logos/turso.svg?raw'
import upstashLogo from './databases-logos/upstash.svg?raw'
import {
  type Database,
  type DatabaseDetail,
  type DbConnected,
  type DbKind,
  type DbLink,
  type DbLinkPartner,
  type DbPartner,
  type DbSetup,
  ENV_TARGETS,
  type EnvTarget,
  PARTNERS,
  PUBLIC_PREFIXES,
  UPSTASH_PLANS,
  UPSTASH_READ_REGIONS,
  envNames,
  partnerPlaces,
  prefixProblem,
  regionCity,
} from '#/lib/databases'

const NAME = /^[a-z0-9_-]{1,64}$/
const failed = (title: string, e: unknown, language: string) => toast.error(title, { description: localizeError((e as Error).message, language), duration: 15_000 })

/** Who runs it, in words: "Neon", or "Another provider". */
export const runBy = (db: { partner: DbPartner }, t: TFunction) => {
  if (db.partner === 'server') return t('storage.thisServer')
  if (db.partner === 'url') return t('storage.otherProvider')
  return PARTNERS[db.partner].label
}

/** Where it is at its provider: "Frankfurt", or null for one added by its connection string. */
const placeOf = (db: { partner: DbPartner; region: string | null; place?: string | null }, t: TFunction) => {
  const at = db.place ?? db.region
  return at ? cityLabel(at, t) : null
}

function cityLabel(region: string, t: TFunction) {
  return t(`storage.regionCity_${region}`, { defaultValue: regionCity(region) })
}

function regionList(regions: string[], t: TFunction, locale: string) {
  return new Intl.ListFormat(locale, { type: 'unit' }).format(regions.map((region) =>
    t(`storage.upstashRegion_${region}`, { defaultValue: UPSTASH_READ_REGIONS[region] ?? region }),
  ))
}

function frameworkLabel(prefix: string, label: string, t: TFunction) {
  if (prefix === 'VITE_') return t('storage.frameworkVite')
  if (prefix === 'PUBLIC_') return t('storage.frameworkAstro')
  return label
}

const LOGOS: Record<DbLinkPartner, string> = { neon: neonLogo, supabase: supabaseLogo, prisma: prismaLogo, upstash: upstashLogo, turso: tursoLogo }

/** A provider's logo on a plain tile; a database's mark for one added by its connection string. */
export function ProviderLogo({ partner, size = 'md', className }: { partner: DbPartner; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const box = size === 'sm' ? 'size-8 rounded-lg p-[7px]' : size === 'md' ? 'size-9 rounded-xl p-2' : 'size-11 rounded-2xl p-2.5'
  if (partner === 'url' || partner === 'server') {
    return (
      <span aria-hidden className={cn('flex shrink-0 items-center justify-center border bg-muted text-muted-foreground [&_svg]:size-full', box, className)}>
        {partner === 'server' ? <Server /> : <DatabaseIcon />}
      </span>
    )
  }
  return <span aria-hidden className={cn('flex shrink-0 items-center justify-center border bg-card [&>svg]:size-full', box, className)} dangerouslySetInnerHTML={{ __html: LOGOS[partner] }} />
}

/** The providers a database can be made at, in the order they're offered. */
export const PROVIDERS: DbPartner[] = [...(onServer ? (['server'] as const) : []), 'neon', 'supabase', 'prisma', 'upstash', 'turso', 'url']

const kindsOf = (partner: DbPartner, t: TFunction, locale: string) => partner === 'url' ? t('storage.dbUrlKinds') : new Intl.ListFormat(locale, { type: 'unit' }).format(PARTNERS[partner].kinds.map((k) => storeLabel(k, t)))

/** One row per provider, with its logo, what it makes and whether its account is linked: picking one starts making a database there. */
export function ProviderChoices({ links, onPick }: { links: DbLink[]; onPick: (partner: DbPartner) => void }) {
  const { t, i18n } = useTranslation()
  return (
    <ul className="flex flex-col gap-2">
      {PROVIDERS.map((p) => {
        const linked = links.find((l) => l.partner === p)
        return (
          <li key={p}>
            <button
              type="button"
              onClick={() => onPick(p)}
              className="group flex w-full items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ProviderLogo partner={p} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-sm font-medium">
                  {runBy({ partner: p }, t)}
                  <span className="rounded-md bg-muted px-1.5 py-px text-[11px] font-normal text-muted-foreground">{kindsOf(p, t, i18n.language)}</span>
                </span>
                <span className="block text-xs text-muted-foreground">{t(`storage.providerDesc_${p}`, { defaultValue: PARTNERS[p].text })}</span>
              </span>
              {linked && <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{t('storage.linkedAccount', { account: linked.account })}</span>}
              <ChevronRight className="size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Where a making is: numbered, the done ones ticked. */
function Steps({ steps, at }: { steps: string[]; at: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {steps.map((s, i) => (
        <li key={s} className={cn('flex items-center gap-1.5', i === at ? 'font-medium text-foreground' : 'text-muted-foreground')}>
          {i > 0 && <span className="mr-0.5 h-px w-4 bg-border" />}
          <span
            className={cn(
              'flex size-5 items-center justify-center rounded-full border text-[11px] tabular-nums',
              i < at && 'border-transparent bg-success/15 text-success',
              i === at && 'border-foreground/50 text-foreground',
            )}
          >
            {i < at ? <Check className="size-3" /> : i + 1}
          </span>
          {s}
        </li>
      ))}
    </ol>
  )
}

/** A choice that's on or off, as a row: what it is, what it does, and its switch. */
function Toggle({ id, label, text, on, onChange }: { id: string; label: string; text: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border px-4 py-3">
      <div>
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p className="mt-0.5 text-xs text-muted-foreground">{text}</p>
      </div>
      <Switch id={id} checked={on} onCheckedChange={onChange} className="mt-0.5" />
    </div>
  )
}

type Made = Database & { warning?: string }

/**
 * Make a database at one provider, each asking what it asks on Vercel: link
 * your account there once, then the provider's own choices (Neon: region and
 * Auth; Supabase: region and the framework whose browser code reads it;
 * Upstash: region, plan, read regions and eviction; another provider: its
 * connection string), then connect a project to it straight away, or later.
 */
export function CreateDatabaseDialog({ partner, onBack, onClose }: { partner: DbPartner; onBack?: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.databases())
  const p = PARTNERS[partner]
  const link = data.links.find((l) => l.partner === partner)
  const [kind, setKind] = useState<DbKind>(p.kinds[0] ?? 'postgres')
  const [name, setName] = useState('')
  const places = partner === 'url' || partner === 'server' ? [] : partnerPlaces(data, partner)
  const [region, setRegion] = useState(places[0] ?? data.home ?? 'us-east-1')
  const [url, setUrl] = useState('')
  const [auth, setAuth] = useState(true)
  const [publicPrefix, setPublicPrefix] = useState('NEXT_PUBLIC_')
  const [plan, setPlan] = useState('free')
  const [readRegions, setReadRegions] = useState<string[]>([])
  const [choosingReads, setChoosingReads] = useState(false)
  const [eviction, setEviction] = useState(false)
  const [made, setMade] = useState<Made | null>(null)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const keyed = p.how === 'key'
  const steps = keyed ? [t('storage.linkAccount'), t('storage.setUp'), t('storage.connectProject')] : [t('storage.setUp'), t('storage.connectProject')]
  const step = made ? 'connect' : keyed && !link ? 'link' : 'setup'
  const at = steps.length - (step === 'connect' ? 1 : step === 'setup' ? 2 : 3)
  const urlOk = partner !== 'url' || (kind === 'postgres' ? /^postgres(ql)?:\/\/\S+$/ : /^rediss?:\/\/\S+$/).test(url)
  const open = (id: string) => {
    onClose()
    void navigate({ to: '/storage/databases/$db', params: { db: id } })
  }
  const setup: DbSetup =
    partner === 'neon' ? { auth } : partner === 'supabase' ? { public_prefix: publicPrefix } : partner === 'upstash' ? { plan, eviction, ...(readRegions.length ? { read_regions: readRegions } : {}) } : {}
  const create = async () => {
    setBusy(true)
    try {
      const done = await askDatabases<Made>({ op: 'create', kind, partner, name, ...(partner === 'url' ? { url } : partner === 'server' ? {} : { region, setup }) })
      await client.invalidateQueries({ queryKey: ['databases'] })
      toast.success(t('storage.createdNamed', { name: done.name }))
      setMade(done)
    } catch (e) {
      failed(t('storage.notCreated'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }
  const moveRegion = (r: string) => {
    setRegion(r)
    setReadRegions((rs) => rs.filter((x) => x !== r))
  }
  const title = step === 'link' ? t('storage.linkYourProvider', { provider: p.label }) : step === 'connect' ? t('storage.connectAProject') : partner === 'url' ? t('storage.dbAdd') : partner === 'server' ? t('storage.dbCreatePostgres') : t(/^[AEIOU]/.test(p.label) ? 'storage.createProviderDbVowel' : 'storage.createProviderDb', { provider: p.label })
  const description =
    step === 'link'
      ? t(onServer ? 'storage.providerSetupServer' : 'storage.providerSetupInstall', { provider: p.label })
      : step === 'connect'
        ? t('storage.dbCreatedConnect', { name: made?.name })
        : partner === 'url'
          ? t('storage.dbUrlHint')
          : partner === 'server'
            ? t('storage.dbServerHint')
          : t('storage.dbMadeInAccount', { provider: p.label, account: link?.account ?? '' })
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && (made ? open(made.id) : onClose())}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex items-center gap-3">
            {onBack && step !== 'connect' && (
              <Button size="icon" variant="ghost" className="-ml-2 size-8" aria-label={t('storage.backToStorage')} onClick={onBack}>
                <ArrowLeft />
              </Button>
            )}
            <ProviderLogo partner={partner} />
            <span className="text-sm font-medium text-muted-foreground">{runBy({ partner }, t)}</span>
          </div>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Steps steps={steps} at={at} />
        {step === 'link' && <LinkFields partner={partner as DbLinkPartner} bare />}
        {step === 'setup' && (
          <>
            <FieldGroup className="gap-5">
              {partner === 'url' && (
                <Field>
                  <FieldLabel>{t('storage.type')}</FieldLabel>
                  <Segmented
                    label={t('storage.type')}
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'postgres', label: 'Postgres' },
                      { value: 'redis', label: 'Redis' },
                    ]}
                    className="self-start"
                  />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="db-name">{t('common.name')}</FieldLabel>
                <Input id="db-name" value={name} autoFocus placeholder={kind === 'postgres' ? 'shop-db' : kind === 'sqlite' ? 'app-db' : 'sessions'} onChange={(e) => setName(e.target.value.toLowerCase())} />
                <FieldDescription>
                  {partner === 'turso' ? t('storage.nameCharactersWithoutUnderscore') : t('storage.nameCharacters')}
                  {partner !== 'url' && partner !== 'server' && ' ' + t(partner === 'upstash' || partner === 'turso' ? 'storage.providerDbNameHint' : 'storage.providerProjectNameHint', { provider: p.label })}
                </FieldDescription>
              </Field>
              {partner === 'url' ? (
                <Field>
                  <FieldLabel htmlFor="db-url">{t('storage.connectionString')}</FieldLabel>
                  <Input id="db-url" value={url} className="font-mono" placeholder={kind === 'postgres' ? 'postgresql://user:password@host:5432/db' : 'rediss://default:password@host:6379'} onChange={(e) => setUrl(e.target.value.trim())} />
                  <FieldDescription>{t('storage.dbEncryptedConnection', { env: kind === 'postgres' ? 'DATABASE_URL' : 'REDIS_URL' })}</FieldDescription>
                </Field>
              ) : partner === 'server' ? null : (
                <Field>
                  <FieldLabel>{partner === 'upstash' ? t('storage.primaryRegion') : t('storage.region')}</FieldLabel>
                  <Select value={region} onValueChange={moveRegion}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {places.map((r, i) => (
                        <SelectItem key={r} value={r}>
                          {cityLabel(r, t)} <span className="font-mono text-xs text-muted-foreground">{r}</span>
                          {i === 0 && data.home && <span className="text-xs text-muted-foreground"> · {t(onServer ? 'storage.nearestServer' : 'storage.nearestInstallation')}</span>}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    {partner === 'turso'
                      ? t('storage.tursoRegionHelp')
                      : t(onServer ? 'storage.dbChooseRegionServer' : 'storage.dbChooseRegionAws')}
                  </FieldDescription>
                </Field>
              )}
              {partner === 'neon' && (
                <Toggle
                  id="db-auth"
                  label="Neon Auth"
                  on={auth}
                  onChange={setAuth}
                  text={
                    <>
                      <Trans t={t} i18nKey="storage.neonAuthHelp" components={{ env: <span className="font-mono" /> }} />
                    </>
                  }
                />
              )}
              {partner === 'supabase' && (
                <Field>
                  <FieldLabel>{t('storage.framework')}</FieldLabel>
                  <Select value={publicPrefix} onValueChange={setPublicPrefix}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PUBLIC_PREFIXES.map(([prefix, who]) => (
                        <SelectItem key={prefix} value={prefix}>
                          {frameworkLabel(prefix, who, t)} <span className="font-mono text-xs text-muted-foreground">{prefix}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    <Trans t={t} i18nKey="storage.dbSupabasePrefix" components={{ env: <span className="font-mono" /> }} values={{ name: `${publicPrefix}SUPABASE_URL` }} />
                  </FieldDescription>
                </Field>
              )}
              {partner === 'upstash' && (
                <>
                  <Field>
                    <FieldLabel>{t('storage.plan')}</FieldLabel>
                    <Select value={plan} onValueChange={setPlan}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {UPSTASH_PLANS.map(([id, label, text]) => (
                          <SelectItem key={id} value={id}>
                            {t(`storage.upstashPlan_${id}`, { defaultValue: label })} <span className="text-xs text-muted-foreground">{t(`storage.upstashDesc_${id}`, { defaultValue: text })}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>{t('storage.upstashCharges')}</FieldDescription>
                  </Field>
                  <Field>
                    <div className="flex items-center justify-between gap-3">
                      <FieldLabel>
                        {t('storage.readRegions')} <span className="font-normal text-muted-foreground">{t('storage.optionOptional')}</span>
                      </FieldLabel>
                      <Button size="sm" variant="ghost" className="-my-1" onClick={() => setChoosingReads((c) => !c)}>
                        {choosingReads ? t('storage.done') : readRegions.length ? t('storage.change') : t('storage.add')}
                      </Button>
                    </div>
                    {choosingReads ? (
                      <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border px-4 py-3 sm:grid-cols-3">
                        {Object.entries(UPSTASH_READ_REGIONS)
                          .filter(([r]) => r !== region)
                          .map(([r, place]) => (
                            <label key={r} className="flex items-center gap-2 text-sm">
                              <Checkbox checked={readRegions.includes(r)} onCheckedChange={(c) => setReadRegions((rs) => (c ? [...rs, r] : rs.filter((x) => x !== r)))} />
                              {t(`storage.upstashRegion_${r}`, { defaultValue: place })}
                            </label>
                          ))}
                      </div>
                    ) : (
                      <FieldDescription>{readRegions.length ? regionList(readRegions, t, i18n.language) : t('storage.upstashReplicas')}</FieldDescription>
                    )}
                  </Field>
                  <Toggle id="db-eviction" label={t('storage.eviction')} on={eviction} onChange={setEviction} text={t('storage.upstashEvictionHelp')} />
                </>
              )}
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={onBack ?? onClose}>
                {onBack ? t('storage.back') : t('storage.cancel')}
              </Button>
              <Button disabled={busy || !NAME.test(name) || (partner === 'turso' && name.includes('_')) || !urlOk} onClick={() => void create()}>
                {busy ? t('storage.creating') : partner === 'url' ? t('storage.add') : t('storage.create')}
              </Button>
            </DialogFooter>
          </>
        )}
        {step === 'connect' && made && (
          <>
            {made.warning && <p className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">{localizeError(made.warning, i18n.language)}</p>}
            <ConnectForm db={made} onDone={() => open(made.id)} cancel={t('storage.skipForNow')} onCancel={() => open(made.id)} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Link an account at a partner, with an API key or access token made in its settings:
 * in a box of its own while making a database, or as a dialog's body (`bare`).
 */
function LinkFields({ partner, bare = false, onLinked }: { partner: DbLinkPartner; bare?: boolean; onLinked?: () => void }) {
  const { t, i18n } = useTranslation()
  const p = PARTNERS[partner]
  const [key, setKey] = useState('')
  const [email, setEmail] = useState('')
  const [org, setOrg] = useState('')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const link = async () => {
    setBusy(true)
    try {
      await askDatabases<DbLink>({ op: 'link', partner, key, ...(partner === 'upstash' ? { email } : org ? { org } : {}) })
      await client.invalidateQueries({ queryKey: ['databases'] })
      toast.success(t('storage.providerLinked', { provider: p.label }))
      onLinked?.()
    } catch (e) {
      failed(t('storage.notLinked'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={cn(!bare && 'rounded-xl border bg-muted/30 px-4 py-4')}>
      {!bare && (
        <>
          <p className="text-sm font-medium">{t('storage.linkYourProvider', { provider: p.label })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t(onServer ? 'storage.providerSetupSettingsServer' : 'storage.providerSetupSettingsInstall', { provider: p.label })}</p>
        </>
      )}
      <FieldGroup className={cn('gap-3', !bare && 'mt-3')}>
        {partner === 'upstash' && (
          <Field>
            <FieldLabel htmlFor="db-link-email">{t('storage.upstashEmail')}</FieldLabel>
            <Input id="db-link-email" value={email} placeholder="you@example.com" onChange={(e) => setEmail(e.target.value.trim())} />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="db-link-key">{t(`storage.providerKeyName_${partner}`, { defaultValue: p.keyName ?? '' })}</FieldLabel>
          <Input id="db-link-key" type="password" value={key} autoComplete="off" className="font-mono" onChange={(e) => setKey(e.target.value.trim())} />
          <FieldDescription>
            <Trans
              t={t}
              i18nKey="storage.providerCredentialHelp"
              components={{ make: <a href={p.keyUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-4" /> }}
              values={{ help: t(`storage.providerKeyHelp_${partner}`, { defaultValue: p.keyHelp ?? '' }) }}
            />
          </FieldDescription>
        </Field>
        {p.org && (
          <Field>
            <FieldLabel htmlFor="db-link-org">
              {t(`storage.providerOrg_${partner}`, { defaultValue: p.org })} <span className="font-normal text-muted-foreground">{t('storage.optionOptional')}</span>
            </FieldLabel>
            <Input id="db-link-org" value={org} autoComplete="off" onChange={(e) => setOrg(e.target.value)} />
            <FieldDescription>{t('storage.providerOrgHelp')}</FieldDescription>
          </Field>
        )}
        <div>
          <Button disabled={busy || key.length < 16 || (partner === 'upstash' && !email.includes('@'))} onClick={() => void link()}>
            <KeyRound />
            {busy ? t('storage.linking') : t('storage.linkProvider', { provider: p.label })}
          </Button>
        </div>
      </FieldGroup>
    </div>
  )
}

/* ── one database ────────────────────────────────────────────── */

export const DB_TABS = ['quickstart', 'projects', 'settings'] as const
export type DbTab = (typeof DB_TABS)[number]

export function DatabasePage({ id, tab: asked }: { id: string; tab?: DbTab }) {
  const { t, i18n } = useTranslation()
  const { data: db } = useSuspenseQuery(q.database(id))
  const now = useNow(db.now, 60_000)
  const role = useRole()
  const may = changesProjects(role)
  const [connecting, setConnecting] = useState(false)
  const navigate = useNavigate()
  const tab: DbTab = asked ?? (db.projects.length ? 'projects' : 'quickstart')
  const go = (t: DbTab) => void navigate({ to: '/storage/databases/$db', params: { db: id }, search: { tab: t }, replace: true })
  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <ProviderLogo partner={db.partner} />
            {db.name}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            <span>
              {storeLabel(db.kind, t)} · {runBy(db, t)}
            </span>
            <span className="text-subtle">·</span>
            <Copyable text={id} />
          </span>
        }
        actions={
          <>
            {!db.problem && <StoreStatus />}
            {db.openUrl && (
              <Button variant="ghost" asChild>
                <a href={db.openUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink />
                  {t('storage.dbOpenAtProvider', { provider: runBy(db, t) })}
                </a>
              </Button>
            )}
            {may && (
              <Button variant="outline" onClick={() => setConnecting(true)}>
                <Plus />
                {t('storage.connectProject')}
              </Button>
            )}
          </>
        }
      />
      {!may && role && <p className="-mt-4 mb-6 max-w-2xl text-xs text-muted-foreground">{membersOnly(role, t('storage.permissionDatabases'), t)}</p>}
      {db.problem && (
        <p className="mb-6 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          {t('storage.dbProviderUnreachable', { provider: runBy(db, t), error: localizeError(db.problem, i18n.language) })}
        </p>
      )}
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t('storage.size')} value={db.stats ? bytes(db.stats.bytes) : '–'} />
        <Stat label={t('nav.projects')} value={num(db.projects.length)} />
        <Stat label={db.partner === 'server' ? t('storage.place') : t('storage.region')} value={db.partner === 'server' ? t('storage.thisServer') : (placeOf(db, t) ?? '–')} />
        <Stat label={t('storage.created')} value={ago(Date.parse(db.createdAt), now, i18n.language)} />
      </div>
      <StoreTabs
        value={tab}
        onChange={go}
        tabs={[
          { id: 'quickstart', label: t('storage.quickstart') },
          { id: 'projects', label: t('nav.projects'), count: db.projects.length },
          { id: 'settings', label: t('nav.settings') },
        ]}
      />
      {tab === 'quickstart' && <Quickstart db={db} may={may} onConnect={() => setConnecting(true)} />}
      {tab === 'projects' && <Projects db={db} may={may} now={now} onConnect={() => setConnecting(true)} />}
      {tab === 'settings' && <Settings db={db} may={may} />}
      {connecting && <ConnectDialog db={db} onClose={() => setConnecting(false)} />}
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Panel className="px-5 py-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="tnum mt-1 truncate text-xl font-semibold">{value}</p>
    </Panel>
  )
}

/** Each partner's env var for functions, which the Postgres clients' code reads, and where migrations go instead. */
const FOR_FUNCTIONS: Partial<Record<DbPartner, string>> = { supabase: 'POSTGRES_URL', prisma: 'DATABASE_URL_POOLED' }
const POOLING: Partial<Record<DbPartner, readonly [string, string]>> = {
  neon: [onServer ? 'storage.dbNeonPoolApp' : 'storage.dbNeonPoolFn', 'DATABASE_URL_UNPOOLED'],
  supabase: [onServer ? 'storage.dbSupabasePoolApp' : 'storage.dbSupabasePoolFn', 'POSTGRES_URL_NON_POOLING'],
  prisma: [onServer ? 'storage.dbPrismaPoolApp' : 'storage.dbPrismaPoolFn', 'DATABASE_URL'],
  server: ['storage.dbServerMigrations', ''],
}

/** Each client's install line and first lines of code. */
const CLIENTS: Record<DbKind, { id: string; label: string; pkg: string; code: string; only?: string }[]> = {
  postgres: [
    {
      id: 'pg',
      label: 'node-postgres',
      pkg: 'pg',
      code: `import { Pool } from 'pg'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const { rows } = await pool.query('select now()')`,
    },
    {
      id: 'drizzle',
      label: 'Drizzle',
      pkg: 'drizzle-orm pg',
      code: `import { drizzle } from 'drizzle-orm/node-postgres'

const db = drizzle(process.env.DATABASE_URL!)
const result = await db.execute('select now()')`,
    },
    {
      id: 'neon',
      label: 'Neon serverless',
      pkg: '@neondatabase/serverless',
      only: 'neon',
      code: `import { neon } from '@neondatabase/serverless'

const sql = neon(process.env.DATABASE_URL!)
const rows = await sql\`select now()\``,
    },
  ],
  sqlite: [
    {
      id: 'libsql',
      label: '@libsql/client',
      pkg: '@libsql/client',
      code: `import { createClient } from '@libsql/client'

const db = createClient({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN })
const { rows } = await db.execute('select 1')`,
    },
  ],
  redis: [
    {
      id: 'upstash',
      label: '@upstash/redis',
      pkg: '@upstash/redis',
      only: 'upstash',
      code: `import { Redis } from '@upstash/redis'

const redis = Redis.fromEnv()
await redis.set('greeting', 'hello')
const greeting = await redis.get('greeting')`,
    },
    {
      id: 'ioredis',
      label: 'ioredis',
      pkg: 'ioredis',
      code: `import Redis from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)
await redis.set('greeting', 'hello')
const greeting = await redis.get('greeting')`,
    },
  ],
}

/** How to use it: connect, install, code. */
function Quickstart({ db, may, onConnect }: { db: DatabaseDetail; may: boolean; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const connected = db.projects.length > 0
  const clients = CLIENTS[db.kind].filter((c) => !c.only || c.only === db.partner)
  const [client, setClient] = useState(clients[0]?.id ?? '')
  const pick = clients.find((c) => c.id === client) ?? clients[0]
  const envs = envNames(db.kind, db.partner, null, db.setup)
  const pooling = db.kind === 'postgres' ? POOLING[db.partner] : undefined
  return (
    <Panel className="px-5 py-6 sm:px-7">
      <ol>
        <Step n={1} title={t('storage.connectAProject')} done={connected}>
          {connected ? (
            <p className="text-sm text-muted-foreground">
              <Trans
                t={t}
                i18nKey="storage.dbProjectsWithVars"
                count={db.projects.length}
                components={{
                  projects: <span>{db.projects.map((c, i) => (
                    <span key={c.project}>
                      {i > 0 && (i18n.language === 'zh-CN' ? '、' : ', ')}
                      <ProjectName id={c.project} />
                    </span>
                  ))}</span>,
                }}
              />
            </p>
          ) : (
            may && (
              <Button size="sm" variant="outline" onClick={onConnect}>
                <Plus />
                {t('storage.connectProject')}
              </Button>
            )
          )}
        </Step>
        <Step n={2} title={t('storage.dbInstallClient')}>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {clients.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setClient(c.id)}
                className={cn('rounded-md border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground', c.id === pick?.id && 'border-foreground/40 bg-muted text-foreground')}
              >
                {c.label}
              </button>
            ))}
          </div>
          {pick && (
            <CodeTabs
              tabs={[
                { id: 'npm', label: 'npm', code: `npm i ${pick.pkg}` },
                { id: 'pnpm', label: 'pnpm', code: `pnpm add ${pick.pkg}` },
                { id: 'yarn', label: 'yarn', code: `yarn add ${pick.pkg}` },
                { id: 'bun', label: 'bun', code: `bun add ${pick.pkg}` },
              ]}
            />
          )}
        </Step>
        <Step n={3} title={t('storage.useIt')}>
          {pick && (
            <CodeTabs
              tabs={[
                { id: 'ts', label: 'TypeScript', code: FOR_FUNCTIONS[db.partner] ? pick.code.replaceAll('process.env.DATABASE_URL', `process.env.${FOR_FUNCTIONS[db.partner]}`) : pick.code },
                { id: 'env', label: '.env.local', code: envs.slice(0, 6).map((e) => `${e}=…`).join('\n') + (envs.length > 6 ? `\n# and ${envs.length - 6} more` : '') },
                ...(db.partner === 'server' ? [] : [{ id: 'cli', label: 'CLI', code: `forkrail env pull ${db.projects[0]?.project ?? '<project>'}` }]),
              ]}
            />
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {t('storage.dbEnvStandardNames')}
            {pooling && ' ' + t(pooling[0], { direct: pooling[1] })}
          </p>
        </Step>
      </ol>
    </Panel>
  )
}

/** The projects it's connected to, the env vars each got, and disconnecting one. */
function Projects({ db, may, now, onConnect }: { db: DatabaseDetail; may: boolean; now: number; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const [leaving, setLeaving] = useState<string | null>(null)
  const client = useQueryClient()
  const disconnect = async (project: string) => {
    try {
      await askDatabases({ op: 'disconnect', id: db.id, project })
      await Promise.all([client.invalidateQueries({ queryKey: ['databases'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.disconnectedNamed', { name: project }), { description: t('storage.redeployWithoutEnv') })
    } catch (e) {
      failed(t('storage.notDisconnected'), e, i18n.language)
      return false
    }
  }
  return (
    <Panel>
      <PanelHeader
        title={t('nav.projects')}
        description={t('storage.dbProjectsHint')}
        actions={
          may && (
            <Button size="sm" variant="outline" onClick={onConnect}>
              <Plus />
              {t('storage.connectProject')}
            </Button>
          )
        }
      />
      {db.projects.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.emptyProjects')}</p>
      ) : (
        <ul>
          {db.projects.map((c) => (
            <li key={c.project} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-5 py-3 text-sm last:border-0">
              <Link to="/projects/$project" params={{ project: c.project }} className="font-medium underline-offset-4 hover:underline">
                <ProjectName id={c.project} />
              </Link>
              <span className="flex min-w-0 flex-wrap gap-1">
                {c.envs.slice(0, 3).map((e) => (
                  <Tag key={e} className="font-mono">
                    {e}
                  </Tag>
                ))}
                {c.envs.length > 3 && <span className="text-xs text-muted-foreground">{t('storage.andMore', { count: c.envs.length - 3 })}</span>}
              </span>
              <span className="ml-auto text-xs text-muted-foreground">{targetsText(c.targets, t, i18n.language)}</span>
              <span className="text-xs text-subtle">{ago(Date.parse(c.at), now, i18n.language)}</span>
              {may && (
                <Button size="sm" variant="ghost" onClick={() => setLeaving(c.project)}>
                  {t('storage.disconnect')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {leaving && (
        <ConfirmDialog
          title={t('storage.disconnectNamed', { name: leaving })}
          description={t('storage.dbDisconnectHint')}
          label={t('storage.disconnect')}
          busy={t('storage.disconnecting')}
          destructive
          onConfirm={() => disconnect(leaving)}
          onClose={() => setLeaving(null)}
        />
      )}
    </Panel>
  )
}

const TARGET_LABEL: Record<EnvTarget, string> = { production: 'storage.targetProduction', preview: 'storage.targetPreview', development: 'storage.targetDevelopment' }

/** The environments a connection writes to, in words: "Production and Preview". */
const targetsText = (targets: EnvTarget[] | undefined, t: TFunction, locale: string) => {
  const labels = (targets ?? ENV_TARGETS).map((target) => t(TARGET_LABEL[target]))
  return labels.length === ENV_TARGETS.length ? t('storage.allEnvironments') : new Intl.ListFormat(locale).format(labels)
}

/**
 * Connect a project: which one, the environments it gets the env vars in (all
 * three to start, as on Vercel), and a prefix for its names if it has more
 * than one database of a kind.
 */
function ConnectForm({ db, onDone, cancel, onCancel }: { db: Pick<Database, 'id' | 'kind' | 'partner' | 'projects' | 'setup'>; onDone: () => void; cancel: string; onCancel: () => void }) {
  const { t, i18n } = useTranslation()
  const { data: projects } = useQuery(q.projectNames())
  const title = useProjectTitles()
  const [project, setProject] = useState('')
  const [targets, setTargets] = useState<EnvTarget[]>(ENV_TARGETS.filter((t) => db.partner !== 'server' || t !== 'development'))
  const [prefix, setPrefix] = useState('')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const open = (projects ?? []).filter((p) => !db.projects.some((c) => c.project === p.name))
  const problem = prefix === '' ? null : prefixProblem(prefix)
  const prefixOk = !problem
  const browserPrefix = problem?.match(/^Not one browsers get \((.+)\)$/)?.[1]
  const envs = envNames(db.kind, db.partner, prefixOk ? prefix : '', db.setup)
  const connect = async () => {
    setBusy(true)
    try {
      const done = await askDatabases<DbConnected>({ op: 'connect', id: db.id, project, ...(prefix ? { prefix } : {}), targets })
      await Promise.all([client.invalidateQueries({ queryKey: ['databases'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.connectedNamed', { name: title(project) }), { description: t('storage.dbConnectedVars', { count: done.envs.length, targets: targetsText(done.targets ?? targets, t, i18n.language) }) })
      onDone()
    } catch (e) {
      failed(t('storage.notConnected'), e, i18n.language)
      setBusy(false)
    }
  }
  return (
    <>
      <FieldGroup className="gap-5">
        <Field>
          <FieldLabel>{t('storage.project')}</FieldLabel>
          <Select value={project} onValueChange={setProject}>
            <SelectTrigger>
              <SelectValue placeholder={open.length ? t('storage.chooseProject') : t('storage.allProjectsConnected')} />
            </SelectTrigger>
            <SelectContent>
              {open.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {title(p.name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>{t('storage.environments')}</FieldLabel>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {ENV_TARGETS.map((target) => (
              <label key={target} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={targets.includes(target)}
                  onCheckedChange={(c) => setTargets((ts) => (c ? ENV_TARGETS.filter((x) => x === target || ts.includes(x)) : ts.filter((x) => x !== target)))}
                />
                {t(TARGET_LABEL[target])}
              </label>
            ))}
          </div>
          <FieldDescription>
            <Trans
              t={t}
              i18nKey={db.partner === 'server' ? 'storage.dbEnvDevelopmentServer' : 'storage.dbEnvDevelopment'}
              components={{ cmd: <span className="font-mono" /> }}
            />
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="db-prefix">
            {t('storage.envPrefix')} <span className="font-normal text-muted-foreground">{t('storage.optionOptional')}</span>
          </FieldLabel>
          <Input id="db-prefix" value={prefix} placeholder={t('storage.none')} className="font-mono" onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
          <FieldDescription>{prefixOk ? <span className="font-mono break-all">{envs.slice(0, 2).join(', ')}{envs.length > 2 && ', ' + t('storage.andMore', { count: envs.length - 2 })}</span> : browserPrefix ? t('storage.dbPrefixPublic', { prefix: browserPrefix }) : t('storage.envPrefixCharacters')}</FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          {cancel}
        </Button>
        <Button disabled={busy || !project || !prefixOk || !targets.length} onClick={() => void connect()}>
          {busy ? t('storage.connecting') : t('storage.connect')}
        </Button>
      </DialogFooter>
    </>
  )
}

function ConnectDialog({ db, onClose }: { db: DatabaseDetail; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.connectProject')}</DialogTitle>
          <DialogDescription>{t('storage.dbConnectDialogHint', { name: db.name })}</DialogDescription>
        </DialogHeader>
        <ConnectForm db={db} onDone={onClose} cancel={t('storage.cancel')} onCancel={onClose} />
      </DialogContent>
    </Dialog>
  )
}

/** What was chosen at the provider when it was made. */
function Chosen({ db }: { db: DatabaseDetail }) {
  const { t, i18n } = useTranslation()
  const s = db.setup ?? {}
  if (db.partner === 'neon') return <Detail label="Neon Auth">{s.auth ? t('storage.authOn') : t('storage.off')}</Detail>
  if (db.partner === 'supabase') {
    const prefix = s.publicPrefix ?? 'NEXT_PUBLIC_'
    const who = PUBLIC_PREFIXES.find(([p]) => p === prefix)?.[1]
    return (
      <Detail label={t('storage.framework')}>
        {who ? frameworkLabel(prefix, who, t) : t('storage.other')} <span className="font-mono text-xs text-muted-foreground">{prefix}</span>
      </Detail>
    )
  }
  if (db.partner === 'turso') return <Detail label={t('storage.group')}>{s.group ?? '–'}</Detail>
  if (db.partner === 'upstash') {
    const plan = s.plan ? t(`storage.upstashPlan_${s.plan}`, { defaultValue: UPSTASH_PLANS.find(([p]) => p === s.plan)?.[1] ?? s.plan[0]!.toUpperCase() + s.plan.slice(1) }) : null
    return (
      <>
        {plan && <Detail label={t('storage.plan')}>{plan}</Detail>}
        <Detail label={t('storage.readRegions')}>{s.readRegions?.length ? regionList(s.readRegions, t, i18n.language) : t('storage.none')}</Detail>
        <Detail label={t('storage.eviction')}>{s.eviction ? t('storage.on') : t('storage.off')}</Detail>
      </>
    )
  }
  return null
}

/** Its name, who runs it, its connection string, and removing or deleting it. */
function Settings({ db, may }: { db: DatabaseDetail; may: boolean }) {
  const { t, i18n } = useTranslation()
  const [secret, setSecret] = useState<string | null>(null)
  const [removing, setRemoving] = useState<null | 'here' | 'partner'>(null)
  const [typed, setTyped] = useState('')
  const client = useQueryClient()
  const navigate = useNavigate()
  const partner = PARTNERS[db.partner].label
  const theirs = db.partner !== 'url' && db.partner !== 'server'
  const reveal = async () => {
    try {
      setSecret((await askDatabases<{ url: string }>({ op: 'secret', id: db.id })).url)
    } catch (e) {
      failed(t('storage.notShown'), e, i18n.language)
    }
  }
  const remove = async (atPartner: boolean) => {
    try {
      await askDatabases({ op: 'delete', id: db.id, partner: atPartner })
      await Promise.all([client.invalidateQueries({ queryKey: ['databases'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(atPartner ? t('storage.deletedNamed', { name: db.name }) : t('storage.removedNamed', { name: db.name }), { description: atPartner ? undefined : t('storage.dbStillInAccount', { provider: partner }) })
      void navigate({ to: '/storage' })
    } catch (e) {
      failed(atPartner ? t('storage.notDeleted') : t('storage.notRemoved'), e, i18n.language)
      return false
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <Panel>
        <PanelHeader title={t('storage.general')} />
        <Detail label={t('common.name')}>
          <span className="font-medium">{db.name}</span>
        </Detail>
        <Detail label="ID">
          <Copyable text={db.id} />
        </Detail>
        <Detail label={t('storage.provider')}>{db.partner === 'url' ? t('storage.dbExternalProvider') : db.partner === 'server' ? t('storage.dbHerePostgres') : t('storage.dbAccountProvider', { provider: partner })}</Detail>
        {db.region && placeOf(db, t) && (
          <Detail label={t('storage.region')}>
            {placeOf(db, t)} <span className="font-mono text-xs text-muted-foreground">{db.place ?? db.region}</span>
            {db.place && db.place !== db.region && <span className="text-xs text-muted-foreground"> · {t('storage.dbNearestMissing', { region: cityLabel(db.region, t), provider: runBy(db, t) })}</span>}
          </Detail>
        )}
        <Chosen db={db} />
        <Detail label={t('storage.connection')}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs break-all">{secret ?? db.shown}</span>
            {may && !secret && (
              <Button size="sm" variant="ghost" onClick={() => void reveal()}>
                {t('storage.show')}
              </Button>
            )}
            {secret && <Copyable text={secret} display={t('storage.copy')} mono={false} />}
          </span>
        </Detail>
      </Panel>
      {may && (
        <Panel className="border-error/30">
          {theirs && (
            <div className="flex flex-wrap items-center justify-between gap-4 border-b px-5 py-4">
              <div>
                <p className="text-sm font-medium">{t('storage.removeFromForkrail')}</p>
                <p className="text-xs text-muted-foreground">{t('storage.dbRemoveHereHint', { provider: partner })}</p>
              </div>
              <Button variant="outline" onClick={() => setRemoving('here')}>
                {t('storage.remove')}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div>
              <p className="text-sm font-medium">{t('storage.deleteDb')}</p>
              <p className="text-xs text-muted-foreground">{db.partner === 'url' ? t('storage.dbRemoveExternalHint') : theirs ? t('storage.dbDeleteProviderHint', { provider: partner }) : t('storage.dbDeleteServerHint')}</p>
            </div>
            <Button variant="destructive" onClick={() => setRemoving(db.partner === 'url' ? 'here' : 'partner')}>
              {t('storage.delete')}
            </Button>
          </div>
        </Panel>
      )}
      {removing === 'here' && (
        <ConfirmDialog
          title={t('storage.removeNamed', { name: db.name })}
          description={db.projects.length ? t('storage.dbRemoveProjects', { projects: new Intl.ListFormat(i18n.language).format(db.projects.map((c) => c.project)) }) : t('storage.emptyDbProjects')}
          label={t('storage.remove')}
          busy={t('storage.removing')}
          destructive
          onConfirm={() => remove(false)}
          onClose={() => setRemoving(null)}
        />
      )}
      {removing === 'partner' && (
        <ConfirmDialog
          title={t('storage.deleteNamed', { name: db.name })}
          description={theirs ? t('storage.dbDeleteProviderConfirm', { provider: partner }) : t('storage.dbDeleteServerConfirm')}
          label={t('storage.delete')}
          busy={t('storage.deleting')}
          destructive
          disabled={typed !== db.name}
          onConfirm={() => remove(true)}
          onClose={() => {
            setRemoving(null)
            setTyped('')
          }}
        >
          <Field>
            <FieldLabel htmlFor="db-confirm">
              <Trans t={t} i18nKey="storage.dbTypeNameToDelete" components={{ name: <span className="font-mono" /> }} values={{ name: db.name }} />
            </FieldLabel>
            <Input id="db-confirm" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
          </Field>
        </ConfirmDialog>
      )}
    </div>
  )
}

/* ── Settings → Integrations ─────────────────────────────────── */

/** The partner accounts linked to make databases in, and removing one. */
export function IntegrationsSettings() {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.databases())
  const now = useNow(data.now, 60_000)
  const role = useRole()
  const may = changesProjects(role)
  const [removing, setRemoving] = useState<DbLink | null>(null)
  const [linking, setLinking] = useState<DbLinkPartner | null>(null)
  const client = useQueryClient()
  const partners: DbLinkPartner[] = ['neon', 'supabase', 'prisma', 'upstash', 'turso']
  const unlink = async (link: DbLink) => {
    try {
      await askDatabases({ op: 'unlink', partner: link.partner })
      await client.invalidateQueries({ queryKey: ['databases'] })
      toast.success(t('storage.removedNamed', { name: PARTNERS[link.partner].label }))
    } catch (e) {
      failed(t('storage.notRemoved'), e, i18n.language)
      return false
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <SettingCard title={t('nav.integrations')} description={t(onServer ? 'storage.integrationsHintServer' : 'storage.integrationsHintAws')}>
        <ul className="-mx-5 border-t">
          {partners.map((p) => {
            const link = data.links.find((l) => l.partner === p)
            const used = data.databases.filter((d) => d.partner === p).length
            return (
              <li key={p} className="flex flex-wrap items-center gap-3 border-b px-5 py-3 last:border-0">
                <ProviderLogo partner={p} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{runBy({ partner: p }, t)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {link
                      ? `${link.account} · ${t(link.linkedBy ? 'storage.providerLinkedAtBy' : 'storage.providerLinkedAt', { when: ago(Date.parse(link.linkedAt), now, i18n.language), name: link.linkedBy })} · ${t('storage.dbCount', { count: used })}`
                      : t(`storage.providerDesc_${p}`, { defaultValue: PARTNERS[p].text })}
                  </span>
                </span>
                {may &&
                  (link ? (
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(link)}>
                      {t('storage.remove')}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setLinking(p)}>
                      {t('storage.link')}
                    </Button>
                  ))}
              </li>
            )
          })}
        </ul>
      </SettingCard>
      {!may && role && <p className="text-xs text-muted-foreground">{membersOnly(role, t('storage.permissionLinkAccounts'), t)}</p>}
      {linking && (
        <Dialog open onOpenChange={(o) => !o && setLinking(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('storage.linkProvider', { provider: PARTNERS[linking].label })}</DialogTitle>
              <DialogDescription>{t(onServer ? 'storage.providerSetupServer' : 'storage.providerSetupInstall', { provider: PARTNERS[linking].label })}</DialogDescription>
            </DialogHeader>
            <LinkFields partner={linking} bare onLinked={() => setLinking(null)} />
          </DialogContent>
        </Dialog>
      )}
      {removing && (
        <ConfirmDialog
          title={t('storage.removeNamed', { name: PARTNERS[removing.partner].label })}
          description={t('storage.unlinkProviderHint')}
          label={t('storage.remove')}
          busy={t('storage.removing')}
          destructive
          onConfirm={() => unlink(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  )
}

