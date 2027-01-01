import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'

import { sendSpaceMail } from '../src/server/space-mail.ts'

test('workspace mail invokes only the local notifier and redacts failures', async (t) => {
  t.mock.property(process, 'env', {
    ...process.env,
    ORBIT_DATA: '',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
    AWS_ACCESS_KEY_ID: 'test-key',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
  })
  const seen: unknown[] = []
  let answer: unknown = { ok: true }
  let fail = false
  t.mock.method(LambdaClient.prototype, 'send', async function (this: LambdaClient, command: InvokeCommand) {
    const endpoint = await this.config.endpoint?.()
    assert.equal(endpoint?.hostname, '127.0.0.1')
    assert.equal(endpoint?.port, 9003)
    assert.equal(command.input.FunctionName, 'orbit-notify')
    assert.equal(command.input.InvocationType, 'RequestResponse')
    seen.push(JSON.parse(new TextDecoder().decode(command.input.Payload as Uint8Array)))
    if (fail) throw new Error('Sensitive backend detail')
    return { Payload: new TextEncoder().encode(JSON.stringify(answer)) }
  })

  await sendSpaceMail('member@example.test', 'login', '014293', 'zh-CN')
  await sendSpaceMail('member@example.test', 'invite', 'Example Workspace', 'en-US')
  assert.deepEqual(seen, [
    { kind: 'space_login', to: 'member@example.test', value: '014293', locale: 'zh-CN' },
    { kind: 'space_invite', to: 'member@example.test', value: 'Example Workspace', locale: 'en-US' },
  ])

  answer = { ok: false, error: 'mail_unavailable' }
  await assert.rejects(sendSpaceMail('member@example.test', 'invite', 'Example Workspace', 'en'), { message: 'mail_unavailable' })
  answer = { ok: false, error: 'Sensitive SMTP detail' }
  await assert.rejects(sendSpaceMail('member@example.test', 'login', '014293', 'en'), { message: 'mail_failed' })
  fail = true
  await assert.rejects(sendSpaceMail('member@example.test', 'login', '014293', 'en'), { message: 'mail_unavailable' })

  const invocations = seen.length
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_PREVIEW_MAIL = '1'
  await assert.rejects(sendSpaceMail('member@example.test', 'login', '014293', 'en'), { message: 'mail_unavailable' })
  assert.equal(seen.length, invocations)
})
