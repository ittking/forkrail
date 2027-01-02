import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useQuery } from '#/lib/react-query'
import { spaceRequest, type SpaceSummary } from '#/lib/spaces'
import { SourceCheck } from './space-source-check'
import { PollInterval } from './space-poll-interval'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

type Repo = { repository: string; branch?: string; tokenId?: string; directory?: string; interval?: number }
export type CheckedSource = { directory: string; scanId: string; detected?: string }
export function SourceFields({
  workspace,
  fixed,
  busy,
  onChange,
}: {
  workspace: SpaceSummary
  fixed?: Repo
  busy: boolean
  onChange: (value: CheckedSource | null) => void
}) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const [name, choose] = useState('')
  const [branch, edit] = useState(fixed?.branch || 'main')
  const grants = useQuery({
    queryKey: ['source-repositories', workspace.id, workspace.role],
    enabled: !fixed,
    queryFn: () => spaceRequest<(Repo & { enabled: boolean })[]>('grants', { slug: workspace.slug, op: 'list' }),
    gcTime: 0,
    retry: false,
  })
  const repos = grants.data?.filter((r) => r.enabled) ?? []
  const selected = fixed ?? repos.find((r) => r.repository === name)
  return (
    <>
      {!fixed && (
        <div className="grid gap-1.5 text-sm">
          <label htmlFor="source-repo">{t('授权仓库', 'Authorized repository')}</label>
          {grants.isError ? (
            <Button type="button" variant="outline" onClick={() => void grants.refetch()}>
              {t('加载失败，重试', 'Loading failed. Retry')}
            </Button>
          ) : grants.isPending ? (
            <p role="status">{t('正在加载仓库…', 'Loading repositories…')}</p>
          ) : !repos.length ? (
            <Link className="underline" to={'/w/' + workspace.id + '/git'}>
              {t('暂无可用仓库，请前往 GitHub 配置', 'No repositories available. Open GitHub configuration')}
            </Link>
          ) : (
            <Select
              value={name}
              disabled={busy}
              onValueChange={(value) => {
                onChange(null)
                choose(value)
                edit(repos.find((r) => r.repository === value)?.branch || 'main')
              }}
            >
              <SelectTrigger id="source-repo" className="w-full min-w-0">
                <SelectValue placeholder={t('选择仓库', 'Select a repository')} />
              </SelectTrigger>
              <SelectContent>
                {repos.map((r) => (
                  <SelectItem key={r.repository} value={r.repository}>
                    {r.repository}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      {selected && (
        <>
          <input type="hidden" name="repository" value={selected.repository} />
          <label className="grid gap-1.5 text-sm">
            {t('生产分支', 'Production branch')}
            <Input name="branch" value={branch} onChange={(e) => edit(e.target.value)} required maxLength={255} />
          </label>
          <SourceCheck
            slug={workspace.slug}
            repository={selected.repository}
            branch={branch}
            initialDirectory={fixed?.directory}
            onChange={onChange}
          />
          {selected.tokenId && <PollInterval key={selected.repository} t={t} busy={busy} initial={selected.interval} />}
        </>
      )}
    </>
  )
}
