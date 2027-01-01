/*
 * A server's builds on GitHub's machines: the workflow a repository needs for it, as
 * `forkrail project NAME --build-on github` prints it (forkrail's crates/cli/src/on_github.rs).
 * It holds no secret: GitHub vouches for the run, and the server gives it the push's build.
 */

export const WORKFLOW_PATH = '.github/workflows/forkrail.yml'

/** The workflow for the dashboard at `origin`, whose server has a processor of Node's type `arch`. */
export function workflowFile(origin: string, arch: string) {
  const at = origin.replace(/\/+$/, '')
  return `# Builds each push on GitHub's machines, for the Forkrail server at the
# address below. It has no secrets and can't change the repository: GitHub
# tells the server whose push this is, and the server gives it that build.
name: Forkrail
on:
  push:
    branches: ['**']
  workflow_dispatch:
permissions:
  id-token: write
jobs:
  build:
    if: \${{ !github.event.deleted }}
    runs-on: ${arch === 'arm64' ? 'ubuntu-24.04-arm' : 'ubuntu-latest'}
    timeout-minutes: 60
    steps:
      - run: curl -fsSL --retry 5 ${at}/_forkrail/build/run.sh | bash -s -- ${at}
`
}

/** GitHub's page for a new file in `repo` on `branch`, filled in with the workflow. */
export function newWorkflowUrl(repo: string, branch: string, file: string) {
  const path = branch.split('/').map(encodeURIComponent).join('/')
  return `https://github.com/${repo}/new/${path}?${new URLSearchParams({ filename: WORKFLOW_PATH, value: file })}`
}
