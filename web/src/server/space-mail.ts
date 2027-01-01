import { askNotifier } from './notifier.ts'

/** Send through the authenticated local VPS notifier. The caller owns code issuance and rate limits. */
export async function sendSpaceMail(email: string, kind: 'login' | 'invite', value: string, locale: string): Promise<void> {
  if (process.env.ORBIT_DATA === 'sample') throw new Error('mail_unavailable')

  let result
  try {
    result = await askNotifier<{ ok: boolean; error?: string }>({
      kind: kind === 'login' ? 'space_login' : 'space_invite',
      to: email,
      value,
      locale,
    })
  } catch {
    // A transport error may include the original request. Keep it out of the API and logs.
    throw new Error('mail_unavailable')
  }
  if (result?.ok !== true) {
    throw new Error(result?.error === 'mail_unavailable' ? 'mail_unavailable' : 'mail_failed')
  }
}
