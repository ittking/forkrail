/*
 * The Firewall's Rule Settings: the project's default rules
 * (lib/default-rules.ts), which the routers run after its own IP blocks and
 * custom rules. Rule Settings shows them as one row, like a group of rules
 * ({@link DefaultRulesFolder}), that opens their page ({@link DefaultRulesPage},
 * through components/firewall-groups.tsx): a switch for them all, and each rule
 * with its own. A change applies at once on every router, with no draft to
 * publish, as attack mode and the DDoS limits do.
 *
 * A new project has them on from its first deployment. A project from before
 * them has them off until a member turns them on, so an upgrade never blocks
 * a path that answered the day before. Shown wherever the control function
 * answers with `default_rules`.
 */

import { ConfirmDialog, failed } from './staged'
import { defaultRuleName, defaultRuleDescription, DEFAULT_RULES_PATH, type DefaultRulesView } from '#/lib/default-rules'
import { InfoTip, useAttackMode } from './firewall-section'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

import { askFirewall, q } from '#/lib/api'
import type { Mitigations } from '#/lib/firewall'
import { ago, dateTime } from '#/lib/format'
import { cn } from '#/lib/utils'
import { say } from '#/lib/place'
import { Switch } from '#/components/ui/switch'
import { Tag } from '#/components/common'
import { SITE_ORIGIN } from '#/site/links'

type Row = DefaultRulesView['rules'][number]

export const DEFAULT_RULES_URL = `${SITE_ORIGIN}${DEFAULT_RULES_PATH}`

/** The default rules as one row of Rule Settings' list, like a group, opening their page. */
export function DefaultRulesFolder({ project }: { project: string }) {
  const { t } = useTranslation()
  const { data } = useAttackMode(project)
  const view = data?.default_rules
  if (!view) return null
  const on = view.rules.filter((r) => r.on).length
  const changed = view.on ? view.rules.filter((r) => r.on !== r.default).length : 0
  return (
    <Link
      to="/projects/$project/firewall/settings"
      params={{ project }}
      search={(s: Record<string, unknown>) => ({ ...s, group: 'default' })}
      className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 rounded-2xl bg-card px-4 py-3.5 shadow-card transition-colors hover:bg-muted/50 md:px-5"
      aria-label={t('fire.openDefaultRules')}
    >
      <span className="flex w-6 justify-center text-muted-foreground">
        <ShieldCheck className="size-4" />
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{t('fire.defaultRules')}</span>
          {view.on ? (
            <>
              <Tag tone="success" className="tnum">
                {t('fire.defaultRulesOnCount', { count: on })}
              </Tag>
              {view.rules.length - on > 0 && <Tag className="tnum">{t('fire.rulesOffCount', { count: view.rules.length - on })}</Tag>}
              {changed > 0 && <Tag tone="warning">{t('fire.defaultRulesChangedCount', { count: changed })}</Tag>}
            </>
          ) : (
            <Tag tone="warning">{t('fire.off')}</Tag>
          )}
        </div>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {view.on ? t('fire.defaultFolderOnHint') : t('fire.defaultFolderOffHint')}
        </p>
      </div>
      <ChevronRight className="size-4 text-subtle" />
    </Link>
  )
}

/** The default rules' own page: a switch for them all, and one for each. */
export function DefaultRulesPage({ project, may }: { project: string; may: boolean }) {
  const { t, i18n } = useTranslation()
  const { data, now } = useAttackMode(project)
  const client = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const [turningOff, setTurningOff] = useState<Row | 'all' | null>(null)
  const view = data?.default_rules
  if (!data || !view) return null

  const save = (m: Mitigations) => client.setQueryData(q.firewallMitigations(project).queryKey, { ...m, now: Date.now() })

  const turn = async (rule: Row, on: boolean) => {
    setBusy(rule.id)
    try {
      save(await askFirewall<Mitigations>(project, { op: 'default_rule', id: rule.id, on }))
      toast.success(t(on ? 'fire.ruleEnabledForProject' : 'fire.ruleDisabledForProject', { name: defaultRuleName(rule, t) }), { description: say(t('fire.allRoutersOneSecond'), t('fire.inForceNow')) })
      return true
    } catch (e) {
      failed(t(on ? 'fire.ruleEnableFailed' : 'fire.ruleDisableFailed', { name: defaultRuleName(rule, t) }), e, i18n.language)
      return false
    } finally {
      setBusy(null)
    }
  }

  const turnAll = async (on: boolean) => {
    setBusy('all')
    try {
      save(await askFirewall<Mitigations>(project, { op: 'default_rules', on }))
      toast.success(t(on ? 'fire.defaultsEnabledForProject' : 'fire.defaultsDisabledForProject'), { description: say(t('fire.allRoutersOneSecond'), t('fire.inForceNow')) })
      return true
    } catch (e) {
      failed(t(on ? 'fire.defaultsEnableFailed' : 'fire.defaultsDisableFailed'), e, i18n.language)
      return false
    } finally {
      setBusy(null)
    }
  }

  const changed = view.on ? view.rules.filter((r) => r.on !== r.default).length : 0

  return (
    <section aria-labelledby="fw-defaults" className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id="fw-defaults" className="title flex items-center gap-1.5 text-base">
            <ShieldCheck className="size-4 text-muted-foreground" />
            {t('fire.defaultRules')}
            <InfoTip>
              {t('fire.defaultRulesRunHint')}
            </InfoTip>
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">{t('fire.defaultRulesHint')}</p>
        </div>
        <a href={DEFAULT_RULES_URL} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-input bg-card px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
          {t('fire.fullList')}
          <ExternalLink className="size-3.5" />
        </a>
      </div>
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-2xl bg-card px-4 py-3.5 shadow-card md:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{view.on ? t('fire.projectOn') : t('fire.projectOff')}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {view.on ? t('fire.defaultRulesOffEffect') : t('fire.existingProjectDefaultRules')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {busy === 'all' && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          <Switch checked={view.on} disabled={!may || !!busy} aria-label={view.on ? t('fire.turnDefaultRulesOff') : t('fire.turnDefaultRulesOn')} onCheckedChange={(v) => (v ? void turnAll(true) : setTurningOff('all'))} />
        </div>
      </div>
      <ul className="overflow-hidden rounded-2xl bg-card shadow-card">
        {view.rules.map((rule) => (
          <li key={rule.id} className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b px-4 py-3.5 last:border-0 md:px-5', !rule.on && 'text-muted-foreground')}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('text-sm font-semibold', rule.on ? 'text-foreground' : 'text-muted-foreground')}>{defaultRuleName(rule, t)}</span>
                {!rule.default && <Tag>{t('fire.offByDefault')}</Tag>}
                {view.on && rule.on !== rule.default && <Tag tone={rule.on ? 'success' : 'warning'}>{rule.on ? t('fire.turnedOn') : t('fire.turnedOff')}</Tag>}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{defaultRuleDescription(rule, t)}</p>
              <p className="mt-1 truncate font-mono text-xs text-subtle" title={rule.examples.join('  ')}>
                {rule.examples.slice(0, 4).join('  ')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {busy === rule.id && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              <Switch
                checked={rule.on}
                disabled={!may || !view.on || !!busy}
                aria-label={rule.on ? t('fire.turnNamedOff', { name: defaultRuleName(rule, t) }) : t('fire.turnNamedOn', { name: defaultRuleName(rule, t) })}
                onCheckedChange={(v) => (v ? void turn(rule, true) : setTurningOff(rule))}
              />
            </div>
          </li>
        ))}
      </ul>
      {(changed > 0 || view.changed_by) && (
        <p className="mt-2 text-xs text-subtle">
          {changed > 0 ? t('fire.defaultOverrides', { count: changed }) : view.on ? t('fire.noDefaultOverrides') : ''}
          {view.changed_by && view.changed_at && (
            <span title={dateTime(Date.parse(view.changed_at), i18n.language)}>
              {t('fire.defaultsChangedBy', { name: view.changed_by, when: ago(Date.parse(view.changed_at), now, i18n.language) })}
            </span>
          )}
        </p>
      )}
      {turningOff === 'all' && (
        <ConfirmDialog
          title={t('fire.disableDefaultsQuestion')}
          description={t('fire.disableDefaultsHint', { env: '/.env', git: '/.git/config' })}
          label={t('fire.turnOff')}
          busy={t('fire.turningOff')}
          destructive
          onConfirm={() => turnAll(false)}
          onClose={() => setTurningOff(null)}
        />
      )}
      {turningOff && turningOff !== 'all' && (
        <ConfirmDialog
          title={t('fire.disableRuleQuestion', { name: defaultRuleName(turningOff, t) })}
          description={t('fire.disableRuleHint', { path: turningOff.examples[0] })}
          label={t('fire.turnOff')}
          busy={t('fire.turningOff')}
          destructive
          onConfirm={() => turn(turningOff, false)}
          onClose={() => setTurningOff(null)}
        />
      )}
    </section>
  )
}
