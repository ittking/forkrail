import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { buildDefaults } from '#/lib/build-settings'
import type { GitFolders } from '#/lib/data/types'
import { cleanFolder, folderMissing } from '#/lib/git'
import { isPreset, presetName } from '#/lib/presets'
import { useQuery } from '#/lib/react-query'
import { spaceRequest } from '#/lib/spaces'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

type Source = { directory: string; scanId: string; detected?: string }
type Props = {
  slug: string
  repository: string
  branch: string
  initialDirectory?: string
  onChange: (value: Source | null) => void
}
type Scan = GitFolders & {
  scanId: string
  details: Record<
    string,
    {
      manager?: string
      build?: string
      install?: string
      output?: string
      unsupported?: boolean
      invalid?: boolean
      workspace?: boolean
    }
  >
}

const presetHints = new Map([
  ['npm, pnpm, yarn or bun install, by the lockfile', 'project.buildJsInstall'],
  ['From requirements.txt, pyproject.toml or Pipfile', 'project.buildPyInstall'],
  ['Written by the framework itself', 'project.buildFrameworkOutput'],
  ['Next.js default (.next)', 'project.buildNextOutput'],
  ['None', 'project.none'],
  ['N/A: the app serves its own files', 'project.buildAppOutput'],
  ['N/A: the server serves its own files', 'project.buildServerOutput'],
  ['npm run build, if the package has one', 'project.buildIfDefined'],
  ['Compiled by orbit', 'project.buildCompiled'],
  ['N/A', 'project.buildNotApplicable'],
])

function relativeDirectory(value: string): string | null {
  if (value.length > 240) return null
  const text = value.trim()
  if (text === '' || text === '.' || text === './') return ''
  const path = text.replace(/^\.\//, '').replace(/\/$/, '')
  const invalid = path
    .split('/')
    .some((part) => !/^[\p{L}\p{N}_. -]+$/u.test(part) || part === '.' || part === '..' || part.toLowerCase() === '.git')
  return invalid ? null : cleanFolder(text)
}

export function SourceCheck({ repository, branch, ...props }: Props) {
  const repo = repository.trim()
  return <RepositorySource key={JSON.stringify([props.slug, repo])} {...props} repository={repo} branch={branch.trim()} />
}

function RepositorySource({ initialDirectory, ...props }: Props) {
  // A manual choice stays in place while checking a different branch of the same repository.
  const [directory, setDirectory] = useState(initialDirectory)
  return <BranchSource key={props.branch} {...props} directory={directory} setDirectory={setDirectory} />
}

function BranchSource({
  slug,
  repository,
  branch,
  onChange,
  directory,
  setDirectory,
}: Omit<Props, 'initialDirectory'> & { directory?: string; setDirectory: (value: string) => void }) {
  const { t, i18n } = useTranslation()
  const word = (zh: string, en: string) => ((i18n.resolvedLanguage ?? i18n.language)?.startsWith('zh') ? zh : en)
  const field = useId()
  const [ready, setReady] = useState(false)
  const hasSource = Boolean(slug && repository && branch)
  useEffect(() => {
    if (!hasSource) return
    const timer = setTimeout(() => setReady(true), 350)
    return () => clearTimeout(timer)
  }, [hasSource])
  const scan = useQuery({
    queryKey: ['workspace-source-inspection', slug, repository, branch],
    queryFn: () => spaceRequest<Scan>('grants', { slug, op: 'inspect', repository, branch }),
    enabled: hasSource && ready,
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  })
  const current = ready && scan.isFetchedAfterMount && !scan.isFetching && !scan.isError ? scan.data : undefined
  const found = current?.branch === branch && current.scanId ? current : undefined
  const input = directory ?? found?.root ?? ''
  const root = relativeDirectory(input)
  const apps = [...new Map(found?.apps.map((app) => [app.folder, app])).values()]
  const app = apps.find((candidate) => candidate.folder === root)
  const details = root !== null && found?.details && Object.hasOwn(found.details, root) ? found.details[root] : undefined
  const block =
    root === null
      ? word(
          '请输入仓库内的相对目录，或留空使用仓库根目录。',
          'Enter a relative path in the repository, or leave it blank for the repository root.',
        )
      : found && folderMissing(root, found)
        ? word('此分支中没有该目录。', 'This directory does not exist on the selected branch.')
        : details?.invalid
          ? word('此目录的应用配置无效。', 'This directory has an invalid app configuration.')
          : details?.unsupported
            ? word('此目录使用了暂不支持的框架或应用类型。', 'This directory uses an unsupported framework or app type.')
            : null

  const framework = app && isPreset(app.framework) ? app.framework : undefined
  const recognized = !!framework || app?.framework === 'static'
  const callback = useRef(onChange)
  useLayoutEffect(() => {
    callback.current = onChange
  }, [onChange])
  const scanId = block ? undefined : found?.scanId
  useLayoutEffect(() => {
    callback.current(scanId && root !== null ? { directory: root, scanId, detected: framework } : null)
  }, [root, scanId, framework])
  useLayoutEffect(() => () => callback.current(null), [])

  const defaults = framework ? buildDefaults(framework) : undefined
  const hint = (value: string | undefined) => {
    if (!value) return word('未检测到', 'Not detected')
    const key = presetHints.get(value)
    if (key) return t(key)
    const alternate = 'npm run build or '
    return value.startsWith(alternate) ? t('project.buildCommandOr', { command: value.slice(alternate.length) }) : value
  }
  const summary = [
    [
      word('框架', 'Framework'),
      app?.framework === 'static' ? word('静态 HTML', 'Static HTML') : framework ? presetName(framework) : word('未检测到', 'Not detected'),
    ],
    [word('包管理器', 'Package manager'), details?.manager || word('未检测到', 'Not detected')],
    [word('安装命令', 'Install command'), details?.install === '' ? t('project.none') : (details?.install ?? hint(defaults?.install))],
    [word('构建命令', 'Build command'), details?.build === '' ? t('project.none') : (details?.build ?? hint(defaults?.build))],
    [
      word('输出目录', 'Output directory'),
      details?.output === '' ? word('应用根目录', 'App root') : (details?.output ?? hint(defaults?.output)),
    ],
  ]
  const failed = ready && !scan.isFetching && (scan.isError || Boolean(current && !found))
  return (
    <section className="grid gap-2 rounded-lg border p-3 text-sm">
      {apps.length > 1 && (
        <div className="grid gap-1">
          <Label htmlFor={field + '-app'}>{word('检测到的应用', 'Detected apps')}</Label>
          <Select value={app ? 'folder:' + app.folder : ''} onValueChange={(value) => setDirectory(value.slice('folder:'.length))}>
            <SelectTrigger id={field + '-app'} className="w-full">
              <SelectValue placeholder={word('选择一个应用', 'Choose an app')} />
            </SelectTrigger>
            <SelectContent>
              {apps.map((item) => (
                <SelectItem key={item.folder} value={'folder:' + item.folder}>
                  {item.folder || word('仓库根目录', 'Repository root')} · {item.name || presetName(item.framework)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="grid gap-1">
        <Label htmlFor={field}>{word('根目录', 'Root directory')}</Label>
        <Input
          id={field}
          name="directory"
          value={input}
          onChange={(event) => setDirectory(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={word('留空使用仓库根目录', 'Leave blank for the repository root')}
          maxLength={240}
          aria-invalid={Boolean(block)}
          aria-describedby={block ? field + '-problem' : undefined}
        />
      </div>
      {block && (
        <p id={field + '-problem'} role="alert" className="text-xs text-destructive">
          {block}
        </p>
      )}
      {failed ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs text-destructive">
            {scan.error?.message === 'archive_too_large'
              ? word(
                  '仓库压缩包超过导入限制（压缩后 16 MiB、解压后 128 MiB，最多 10,000 项）。',
                  'Archive exceeds the import limits of 16 MiB compressed, 128 MiB expanded or 10,000 entries.',
                )
              : scan.error?.message === 'invalid_zip'
                ? word('仓库压缩包包含不支持的路径或链接。', 'The repository archive contains unsupported paths or links.')
                : word(
                    '无法检查此分支。请确认仓库授权和分支名称。',
                    'Could not inspect this branch. Check repository access and the branch name.',
                  )}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void scan.refetch()}>
            {word('重试', 'Retry')}
          </Button>
        </div>
      ) : !found ? (
        <p role="status" className="text-xs text-muted-foreground">
          {hasSource
            ? word('正在检查分支…', 'Inspecting branch…')
            : word('请先选择仓库并填写分支。', 'Select a repository and enter a branch first.')}
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span
              role="status"
              className={
                'text-xs font-medium ' +
                (block
                  ? 'text-destructive'
                  : recognized && !details?.workspace
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400')
              }
            >
              {block
                ? details?.unsupported
                  ? word('暂不支持', 'Unsupported')
                  : word('请修正配置', 'Check configuration')
                : !recognized
                  ? word('需要配置', 'Configuration needed')
                  : details?.workspace
                    ? word('已识别，请检查工作区依赖', 'Detected · Check workspace dependencies')
                    : word('已识别支持的类型', 'Supported type detected')}
            </span>
            <Button type="button" size="sm" variant="ghost" onClick={() => void scan.refetch()}>
              {word('重新检测', 'Check again')}
            </Button>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            {summary.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {!block && !recognized && (
            <p className="text-xs text-muted-foreground">
              {word(
                '未识别到框架预设。可以继续，但可能需要手动配置安装、构建和输出。',
                'No framework preset matched. You can continue, but may need to configure install, build, and output settings manually.',
              )}
            </p>
          )}
          {details?.workspace && (
            <p className="text-xs text-muted-foreground">
              {word(
                '选择子目录时只部署该目录中的文件。请确认构建不依赖其他目录的包或根目录的锁文件。',
                'Only the selected directory is deployed. Check dependencies on sibling packages or root lockfiles.',
              )}
            </p>
          )}
        </>
      )}
    </section>
  )
}
