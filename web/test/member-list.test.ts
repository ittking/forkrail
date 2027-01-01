import assert from 'node:assert/strict'
import test from 'node:test'
import { memberList, memberRole } from '../src/lib/member-list.ts'
import type { SpaceMember } from '../src/lib/spaces.ts'

const members: SpaceMember[] = [
  { id: 'a', name: '小王', email: 'wang@example.test', role: 'owner', pending: false },
  { id: 'b', name: 'Alex', email: 'alex@example.test', role: 'developer', pending: false },
  { id: 'c', name: 'Chen', email: 'chen@example.test', role: 'developer', pending: true },
]
test('member status totals follow the selected role independently of the search', () => {
  assert.deepEqual(memberList(members, undefined, 'all', '').counts, { all: 3, active: 2, pending: 1 })
  const found = memberList(members, 'developer', 'pending', ' CHEN@ ')
  assert.deepEqual(found.counts, { all: 2, active: 1, pending: 1 })
  assert.deepEqual(found.rows, [members[2]])
  assert.deepEqual(memberList(members, 'developer', 'active', 'chen').rows, [])
  assert.deepEqual(memberList(members, undefined, 'active', '小王').rows, [members[0]])
  assert.deepEqual(memberList(members, 'viewer', 'all', '').rows, [])
})
test('member links accept only known workspace roles', () => {
  assert.equal(memberRole('admin'), 'admin')
  for (const invalid of [null, 'guest', ['admin'], 'constructor', 1]) assert.equal(memberRole(invalid), undefined)
})
