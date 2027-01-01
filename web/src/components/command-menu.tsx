import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import { useQuery } from '#/lib/react-query'
import { Camera, Crosshair, Eye, EyeOff, FolderPlus, Moon, Settings, Sun } from 'lucide-react'
import { TEAM, TEAM_MORE } from './navigation'

import { q } from '#/lib/api'
import { useTheme } from '#/lib/theme'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '#/components/ui/command'
import { ProjectLogo } from './project-logo'
import { toggleBlur, toggleDemo, toggleWatched, useViewMode } from './demo'
import { startPicking } from './blur'
import { takeScreenshot } from './screenshot'
import { watched } from '#/lib/view-mode'
import { useProjectTitles } from './project-name'

const PAGES = [...TEAM, ...TEAM_MORE]

export function CommandMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: projects = [] } = useQuery(q.projectNames())
  const title = useProjectTitles()
  const { resolved, toggle } = useTheme()
  const view = useViewMode()
  const run = (fn: () => void) => () => {
    onOpenChange(false)
    fn()
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={t('command.find')} description={t('command.description')} className="sm:max-w-xl">
      <Command filter={(value, search) => (value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0)}>
        <CommandInput placeholder={t('command.placeholder')} />
        <CommandList className="max-h-[min(60vh,440px)]">
          <CommandEmpty>{t('command.empty')}</CommandEmpty>
          <CommandGroup heading={t('nav.projects')}>
            {projects.map((p) => (
              // Found by either name: the one it's shown by, or its id, which its addresses keep.
              <CommandItem key={p.name} value={`project ${title(p.name)} ${p.name} ${p.domain}`} onSelect={run(() => navigate({ to: '/projects/$project', params: { project: p.name } }))}>
                <ProjectLogo name={p.name} className="size-5 text-2xs" />
                <span>{title(p.name)}</span>
                <span className="truncate text-xs text-muted-foreground">{p.domain}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={t('command.pages')}>
            {PAGES.map((p) => (
              <CommandItem key={p.to} value={`page ${t(p.label, { lng: 'en' })} ${t(p.label, { lng: 'zh-CN' })}`} onSelect={run(() => navigate({ to: p.to }))}>
                <p.icon />
                {t(p.label)}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={t('command.actions')}>
            <CommandItem value={`action new project create ${t('projects.new', { lng: 'zh-CN' })}`} onSelect={run(() => navigate({ to: '/new' }))}>
              <FolderPlus />
              {t('projects.new')}
            </CommandItem>
            <CommandItem value={`action theme dark light toggle ${t('command.dark', { lng: 'zh-CN' })} ${t('command.light', { lng: 'zh-CN' })}`} onSelect={run(toggle)}>
              {resolved === 'dark' ? <Sun /> : <Moon />}
              {t(resolved === 'dark' ? 'command.light' : 'command.dark')}
              <CommandShortcut>{t('common.theme')}</CommandShortcut>
            </CommandItem>
            <CommandItem value={`action demo values mode recording hide fake names privacy ${t('command.demoOn', { lng: 'zh-CN' })} ${t('command.demoOff', { lng: 'zh-CN' })}`} onSelect={run(() => toggleDemo(view))}>
              {view.mode === 'demo' ? <Eye /> : <EyeOff />}
              {t(view.mode === 'demo' ? 'command.demoOff' : 'command.demoOn')}
            </CommandItem>
            <CommandItem value={`action blur recording hide cover names privacy ${t('command.blurOn', { lng: 'zh-CN' })} ${t('command.blurOff', { lng: 'zh-CN' })}`} onSelect={run(() => toggleBlur(view))}>
              {view.blur ? <Eye /> : <EyeOff />}
              {t(view.blur ? 'command.blurOff' : 'command.blurOn')}
            </CommandItem>
            <CommandItem value={`action screenshot visible window picture capture image ${t('command.visible', { lng: 'zh-CN' })}`} onSelect={run(() => takeScreenshot('visible'))}>
              <Camera />
              {t('command.visible')}
            </CommandItem>
            <CommandItem value={`action screenshot full page whole picture capture long image ${t('command.full', { lng: 'zh-CN' })}`} onSelect={run(() => takeScreenshot('full'))}>
              <Camera />
              {t('command.full')}
            </CommandItem>
            <CommandItem value={`action demo and recording settings account names opacity ${t('command.demo', { lng: 'zh-CN' })}`} onSelect={run(() => navigate({ to: '/account/demo' }))}>
              <Settings />
              {t('command.demo')}
            </CommandItem>
            {view.blur && (
              <CommandItem value={`action pick what to hide blur recording ${t('command.pick', { lng: 'zh-CN' })}`} onSelect={run(startPicking)}>
                <Crosshair />
                {t('command.pick')}
              </CommandItem>
            )}
            {watched(view) && (
              <CommandItem value={`action show real names demo blur off ${t('command.real', { lng: 'zh-CN' })}`} onSelect={run(() => toggleWatched(view))}>
                <Eye />
                {t('command.real')}
                <CommandShortcut>H</CommandShortcut>
              </CommandItem>
            )}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
