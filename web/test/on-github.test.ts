import assert from 'node:assert/strict'
import { test } from 'node:test'

import { newWorkflowUrl, workflowFile } from '../src/lib/on-github.ts'

test("the workflow names the server, asks for nothing but GitHub's word, and has no secret", () => {
  const file = workflowFile('https://203.0.113.7:4747/', 'x64')
  assert.ok(file.includes('curl -fsSL --retry 5 https://203.0.113.7:4747/_forkrail/build/run.sh | bash -s -- https://203.0.113.7:4747\n'))
  assert.ok(file.includes('permissions:\n  id-token: write\njobs:'))
  assert.ok(file.includes('if: ${{ !github.event.deleted }}') && file.includes('runs-on: ubuntu-latest'))
  assert.ok(!file.includes('secrets.'))
  assert.ok(workflowFile('https://a.example', 'arm64').includes('runs-on: ubuntu-24.04-arm'))
})

test("GitHub's page for the file takes a branch with slashes and the whole file", () => {
  const url = new URL(newWorkflowUrl('ada/shop', 'feature/a b', 'x: "&#"\n'))
  assert.equal(url.pathname, '/ada/shop/new/feature/a%20b')
  assert.equal(url.searchParams.get('filename'), '.github/workflows/forkrail.yml')
  assert.equal(url.searchParams.get('value'), 'x: "&#"\n')
})
