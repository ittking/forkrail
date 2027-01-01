// npm test
//
// Which env var names a project may set: the platform's own are refused, the six switches the docs
// name are taken (the CLI's deploy.rs `RESERVED_ENV`, `RESERVED_ENV_PREFIXES` and `SWITCH_ENV`).

import assert from 'node:assert/strict'
import { test } from 'node:test'

const { reservedEnv } = await import('../src/lib/env-names.ts')

test("the switches are a project's to set, the platform's other names are not", () => {
  for (const name of ['ORBIT_CODE_CACHE', 'ORBIT_MODULE_PACK', 'ORBIT_NEXT_IMAGE_LIBRARY', 'ORBIT_PRIME', 'ORBIT_PRIME_PATHS', 'ORBIT_WHOLE_PACKAGES']) {
    assert.equal(reservedEnv(name), false, name)
  }
  for (const name of ['ORBIT_SHARED_ROLE', 'ORBIT_CODE_CACHE_OBJECT', 'ORBIT_CODE_CACHE_SECRET', 'ORBIT_APP_ENTRY', 'AWS_LAMBDA_EXEC_WRAPPER', '_X_AMZN_TRACE_ID', 'PATH', 'TZ']) {
    assert.equal(reservedEnv(name), true, name)
  }
  assert.equal(reservedEnv('DATABASE_URL'), false)
  // Only as written: in another case it's one of the platform's names.
  assert.equal(reservedEnv('ORBIT_Code_Cache'), true)
})
