/*
 * Saving a project's function settings (memory, max duration, concurrent compute, a server's
 * copies, disk and busy times): sent to the control function, shown as saved at once, and offered to production as a
 * redeploy where that's what puts them in force.
 */

import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { toast } from 'sonner'

import { openDeploymentAction } from '#/components/actions'
import { q, saveFunctionSettings } from '#/lib/api'
import type { Deployment } from '#/lib/data/types'
import type { Busy } from '#/lib/busy'
import { useQueryClient } from '#/lib/react-query'

export type FunctionChange = { memoryMb?: number | null; maxDurationS?: number | null; concurrent?: boolean | null; maxInflight?: number | null; copies?: number | null; diskGb?: number | null; busy?: Busy }

/** Those the router takes within seconds, without a redeploy. */
const AT_ONCE = ['maxInflight', 'copies', 'diskGb', 'busy']

export function useFunctionSave(project: string, production: Deployment | undefined) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [saving, setSaving] = useState<string | null>(null)

  const save = async (id: string, change: FunctionChange) => {
    const labels: Record<string, string> = {
      Memory: t('project.functionMemory'),
      'Memory limit': t('project.memoryLimit'),
      'Max duration': t('project.maxDuration'),
      'Concurrent compute': t('project.concurrentCompute'),
      Copies: t('project.serverCopies'),
      'Request timeout': t('project.serverTimeout'),
      'Busy times': t('project.busyTimes'),
      Disk: t('project.disk'),
    }
    const what = labels[id] ?? id
    setSaving(id)
    try {
      const r = await saveFunctionSettings({ data: { project, ...change } })
      if (!r.ok) {
        toast.error(t('project.settingFailed', { setting: what }), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      // Show what was saved at once; the page's other data reloads behind it.
      const { copies, diskGb, busy, ...rest } = change
      const own = { ...(copies !== undefined ? { copies } : {}), ...(diskGb !== undefined ? { diskGb } : {}), ...(busy ? { busy } : {}) }
      client.setQueryData(q.settings(project).queryKey, (old) => {
        if (!old?.functions) return old
        const f = old.functions
        return { ...old, functions: { ...f, ...rest, ...(f.server ? { server: { ...f.server, ...own } } : {}) } }
      })
      void client.invalidateQueries({ queryKey: ['settings', project] })
      if (diskGb !== undefined) void client.invalidateQueries({ queryKey: ['disk', project] })
      const atOnce = Object.keys(change).every((k) => AT_ONCE.includes(k))
      const redeploy = production && !atOnce
      toast.success(t('project.settingSaved', { setting: what }), {
        description: !atOnce ? t('project.nextDeployUses') : Object.keys(own).length ? t('project.settingImmediate') : t('project.concurrentImmediate'),
        action: redeploy ? { label: t('project.redeployProduction'), onClick: () => openDeploymentAction('redeploy', production) } : undefined,
        // With a button it stays long enough to be read and clicked.
        duration: redeploy ? 12_000 : undefined,
      })
    } catch (e) {
      toast.error(t('project.settingFailed', { setting: what }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(null)
    }
  }
  return { save, saving }
}
