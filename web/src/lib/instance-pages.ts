// These operations apply to the VPS itself. Project and member screens live under /w/{spaceId}.
export const instancePages = [
  ['/infrastructure', '整机资源', 'Server resources'],
  ['/settings/backups', '备份', 'Backups'],
  ['/settings/updates', '系统更新', 'Updates'],
  ['/settings/deployments', '构建并发', 'Build concurrency'],
  ['/settings/agents', '代理和 CLI', 'Agents and CLI'],
] as const
export function instancePage(path: string) {
  return instancePages.some(([href]) => href === path)
}
