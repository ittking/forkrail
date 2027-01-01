/*
 * The VPS notification service sends SMTP email and webhooks. The dashboard
 * invokes the local service for verification and tests. The service decrypts
 * the saved SMTP password and webhook secrets.
 */

import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'

import { client } from './aws.ts'

const FUNCTION = 'orbit-notify'

/** What it's asked, as it reads it. */
export type NotifierRequest =
  | { kind: 'test_email'; to: string }
  | { kind: 'verify_email'; to: string; link: string; name: string }
  | { kind: 'test_webhook'; webhook: string }
  | { kind: 'space_login' | 'space_invite'; to: string; value: string; locale: string }

const NOTIFIER_UNAVAILABLE = "The Orbit VPS notification service is unavailable. Check that the Orbit server service is running."

/** Ask the sender something and wait for its answer. Its own refusals come back in its answer (`ok: false`). */
export async function askNotifier<T>(request: NotifierRequest): Promise<T> {
  let out
  try {
    out = await client(LambdaClient).send(new InvokeCommand({ FunctionName: FUNCTION, InvocationType: 'RequestResponse', Payload: new TextEncoder().encode(JSON.stringify(request)) }))
  } catch (e) {
    if ((e as { name?: string }).name === 'ResourceNotFoundException') throw new Error(NOTIFIER_UNAVAILABLE)
    throw e
  }
  const text = out.Payload ? new TextDecoder().decode(out.Payload) : ''
  if (out.FunctionError) {
    let message = text
    try {
      message = (JSON.parse(text) as { errorMessage?: string }).errorMessage ?? text
    } catch {
      /* not JSON: show it as it came */
    }
    throw new Error(`The notifier failed: ${message.slice(0, 500)}`)
  }
  return JSON.parse(text) as T
}
