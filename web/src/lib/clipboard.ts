import type { TFunction } from 'i18next'
import { toast } from 'sonner'

/** Only show success once the browser accepts the copy. Never put secrets in the error toast. */
export async function copyText(text: string, t: TFunction, onCopied?: () => void): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    toast.error(t('shared.copyFailed'))
    return false
  }
  onCopied?.()
  return true
}
