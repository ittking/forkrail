/*
 * Team settings → Deployments, on a server of one's own: how many builds it makes at once
 * (crates/server/src/turns.rs in forkrail/forkrail).
 */

import { useState } from 'react'
import { toast } from 'sonner'

import { q, saveBuildsAtOnce } from '#/lib/api'
import { buildChoices } from '#/lib/busy'
import { useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { useRole } from '#/lib/roles'
import { SaveButton, SettingCard } from './settings'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

const AUTO = 'auto'
const many = (n: number) => (n === 1 ? 'one build' : `${n} builds`)

export function BuildsCard() {
  const owner = useRole() === 'Owner'
  const client = useQueryClient()
  const { data } = useSuspenseQuery(q.builds())
  const was = data.atOnce === null ? AUTO : String(data.atOnce)
  const [chosen, setChosen] = useState(was)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      client.setQueryData(q.builds().queryKey, await saveBuildsAtOnce({ data: { atOnce: chosen === AUTO ? null : Number(chosen) } }))
      toast.success('Builds at once saved', { description: 'The next build goes by it.' })
    } catch (e) {
      toast.error('Builds at once weren’t saved', { description: (e as Error).message, duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const now = [data.running ? `${many(data.running)} running` : null, data.waiting ? `${data.waiting} waiting` : null].filter(Boolean).join(', ')
  return (
    <SettingCard
      title="Builds at once"
      description={`How many deployments this server builds at the same time. With ${data.processors === 1 ? 'one processor' : `${data.processors} processors`} and ${data.memoryGb} GB of memory, ${many(data.most)} at a time ${data.most === 1 ? 'suits' : 'suit'} it.`}
      hint={owner ? (now ? `Now: ${now}.` : 'The next build goes by it.') : 'An owner can change this.'}
      action={<SaveButton busy={saving} dirty={owner && chosen !== was} onClick={() => void save()} />}
    >
      <div className="flex flex-col items-start gap-2">
        <Select value={chosen} onValueChange={setChosen} disabled={!owner}>
          <SelectTrigger className="w-full max-w-64" aria-label="Builds at once">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO}>By the server’s size ({data.most})</SelectItem>
            {buildChoices(data).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n === 1 ? 'One at a time' : `Up to ${n}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Another build starts only while your apps leave the memory for it. The others wait in line and start as soon as there’s room.</p>
      </div>
    </SettingCard>
  )
}
