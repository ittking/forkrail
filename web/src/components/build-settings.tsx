/*
 * A project's Build and Output Settings, as Vercel's import and project
 * settings show them: the build command, the output folder and the install
 * command, each showing the framework preset's own until "Override" is turned
 * on. On import they're folded away under their heading (`BuildSettingsSection`);
 * a project's settings show the fields themselves (`BuildSettingsFields`).
 */

import { useTranslation } from 'react-i18next'
import { useId, useRef, useState } from 'react'
import { ChevronRight, Pencil } from 'lucide-react'

import { InfoTip } from '#/components/firewall-section'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#/components/ui/collapsible'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Label } from '#/components/ui/label'
import { Switch } from '#/components/ui/switch'
import { BUILD_FIELDS, MAX_BUILD_SETTING, buildDefaults, buildSettingProblem, hasBuildSettings, type BuildKey, type BuildSettings } from '#/lib/build-settings'
import { cn } from '#/lib/utils'

/** The three fields: each the preset's own (a placeholder) until it's overridden. */
export function BuildSettingsFields({
  value,
  onChange,
  preset,
  disabled,
  idPrefix,
}: {
  value: BuildSettings
  onChange: (next: BuildSettings) => void
  /** The framework preset chosen (lib/presets.ts), or AUTO: what the placeholders say. */
  preset: string
  disabled?: boolean
  idPrefix?: string
}) {
  const { t } = useTranslation()
  const own = useId()
  const prefix = idPrefix ?? own
  const defaults = buildDefaults(preset)
  const presetHint = (value: string) => {
    switch (value) {
      case "npm, pnpm, yarn or bun install, by the lockfile": return t('project.buildJsInstall')
      case "From requirements.txt, pyproject.toml or Pipfile": return t('project.buildPyInstall')
      case "Written by the framework itself": return t('project.buildFrameworkOutput')
      case "Next.js default (.next)": return t('project.buildNextOutput')
      case "None": return t('project.none')
      case "N/A: the app serves its own files": return t('project.buildAppOutput')
      case "N/A: the server serves its own files": return t('project.buildServerOutput')
      case "npm run build, if the package has one": return t('project.buildIfDefined')
      case "Compiled by forkrail": return t('project.buildCompiled')
      case "N/A": return t('project.buildNotApplicable')
      case "npm run build, or the framework's own": return t('project.buildAutoCommand')
      case "The framework's own (dist, build, public…)": return t('project.buildAutoOutput')
      default: return value.startsWith('npm run build or ')
        ? t('project.buildCommandOr', { command: value.slice('npm run build or '.length) })
        : value
    }
  }
  const inputs = useRef<Partial<Record<BuildKey, HTMLInputElement | null>>>({})
  const placeholder: Record<BuildKey, string> = { buildCommand: presetHint(defaults.build), outputDirectory: presetHint(defaults.output), installCommand: presetHint(defaults.install) }
  // What an override starts from: the preset's own command or folder, ready to edit.
  const start: Record<BuildKey, string> = { buildCommand: defaults.own.build, outputDirectory: defaults.own.output, installCommand: '' }

  const set = (key: BuildKey, v: string | null) => onChange({ ...value, [key]: v })
  return (
    <div className="grid gap-4">
      {BUILD_FIELDS.map((f) => {
        const on = value[f.key] !== null
        const id = `${prefix}-${f.key}`
        const problem = buildSettingProblem(f.key, value[f.key])
        const label = t(`project.${f.key}`)
        const feedback = problem?.endsWith('characters.')
          ? t('project.buildLength', { label, max: MAX_BUILD_SETTING })
          : problem?.endsWith('one line.')
            ? t('project.buildLine', { label })
            : problem ? t('project.buildFolder', { label }) : null
        const emptyNote = on && !value[f.key]?.trim() ? t(`project.${f.key}Empty`) : null
        return (
          <div key={f.key} className="grid gap-1.5">
            <div className="flex items-center gap-1">
              <Label htmlFor={id}>{label}</Label>
              <InfoTip label={t('project.buildAbout', { label })}>
                {t(`project.${f.key}About`)} {t('project.buildFilePrecedence', { file: f.file })}
              </InfoTip>
            </div>
            <InputGroup data-disabled={disabled ? true : undefined} className={cn(!on && 'bg-muted/60')}>
              <InputGroupInput
                id={id}
                ref={(el) => {
                  inputs.current[f.key] = el
                }}
                value={on ? value[f.key]! : ''}
                onChange={(e) => set(f.key, e.target.value)}
                placeholder={on ? (f.key === 'installCommand' ? 'npm install' : start[f.key] || placeholder[f.key]) : placeholder[f.key]}
                disabled={!on || disabled}
                aria-invalid={!!problem}
                aria-describedby={problem || emptyNote ? `${id}-hint` : undefined}
                className="font-mono text-xs md:text-xs disabled:opacity-100 disabled:placeholder:text-muted-foreground"
                autoComplete="off"
                spellCheck={false}
              />
              <InputGroupAddon align="inline-end" className="gap-1.5">
                <Pencil className={cn('size-3.5', on ? 'text-foreground' : 'text-subtle')} aria-hidden />
                <Switch
                  size="sm"
                  checked={on}
                  disabled={disabled}
                  aria-label={t('project.buildOverride', { label })}
                  onCheckedChange={(checked) => {
                    set(f.key, checked ? start[f.key] : null)
                    if (checked) requestAnimationFrame(() => inputs.current[f.key]?.focus())
                  }}
                />
              </InputGroupAddon>
            </InputGroup>
            {(problem || emptyNote) && (
              <p id={`${id}-hint`} className={cn('text-xs', problem ? 'text-error' : 'text-muted-foreground')}>
                {feedback ?? emptyNote}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** The fields folded under their heading, as on Vercel's import: open by itself when something is overridden. */
export function BuildSettingsSection(props: Parameters<typeof BuildSettingsFields>[0] & { defaultOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(props.defaultOpen ?? hasBuildSettings(props.value))
  const changed = BUILD_FIELDS.filter((f) => props.value[f.key] !== null).length
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-xl px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden />
        {t('project.buildOutputTitle')}
        {!open && changed > 0 && <span className="ml-auto text-xs font-normal text-muted-foreground">{t('project.buildOverrides', { count: changed })}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-4 pt-3 pb-4">
        <BuildSettingsFields {...props} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Whether every field can be sent as it is. */
export function buildSettingsReady(s: BuildSettings): boolean {
  return BUILD_FIELDS.every((f) => !buildSettingProblem(f.key, s[f.key]))
}
