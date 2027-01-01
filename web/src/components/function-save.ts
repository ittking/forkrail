/*
 * Saving a project's function settings (memory, max duration, concurrent compute, a server's
 * copies, disk and busy times): sent to the control function, shown as saved at once, and offered to production as a
 * redeploy where that's what puts them in force.
 */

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
  const client = useQueryClient()
  const [saving, setSaving] = useState<string | null>(null)

  const save = async (what: string, change: FunctionChange) => {
    setSaving(what)
    try {
      const r = await saveFunctionSettings({ data: { project, ...change } })
      if (!r.ok) {
        toast.error(`${what} wasn't saved`, { description: r.error, duration: 15_000 })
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
      toast.success(`${what} saved`, {
        description: !atOnce ? 'The next deployment or redeploy uses it.' : Object.keys(own).length ? 'In force within seconds. No redeploy needed.' : 'Deployments running concurrent compute take it within seconds. No redeploy needed.',
        action: redeploy ? { label: 'Redeploy production', onClick: () => openDeploymentAction('redeploy', production) } : undefined,
        // With a button it stays long enough to be read and clicked.
        duration: redeploy ? 12_000 : undefined,
      })
    } catch (e) {
      toast.error(`${what} wasn't saved`, { description: (e as Error).message, duration: 15_000 })
    } finally {
      setSaving(null)
    }
  }
  return { save, saving }
}
