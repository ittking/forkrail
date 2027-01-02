import {
  DropdownMenu, DropdownMenuContent, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { createInstance } from 'i18next'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { ChevronDown, Languages } from 'lucide-react'
import { cookie, detect, preference, type Locale, type Preference } from './detect'
import { resources } from './catalog'

type Initial = { choice: Preference; locale: Locale }
const Preferences = createContext<{ choice: Preference; select: (value: Preference) => void } | null>(null)
const browser = () => detect(navigator.languages?.join(',') || navigator.language)

export function LanguageProvider({ initial, children }: { initial: Initial; children: ReactNode }) {
  const [choice, setChoice] = useState(initial.choice)
  // Never share a mutable language between concurrent server requests.
  const [instance] = useState(() => {
    const i = createInstance()
    void i.init({
      resources,
      lng: initial.locale, fallbackLng: 'en', initAsync: false,
      interpolation: { escapeValue: false },
    })
    return i
  })
  useEffect(() => {
    if (choice !== 'auto') return
    const update = () => { void instance.changeLanguage(browser()) }
    window.addEventListener('languagechange', update)
    return () => window.removeEventListener('languagechange', update)
  }, [choice, instance])
  function select(next: Preference) {
    setChoice(next)
    void instance.changeLanguage(next === 'auto' ? browser() : next)
    try {
      document.cookie = `${cookie}=${next}; Path=/; Max-Age=${next === 'auto' ? 0 : 31536000}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
    } catch { /* The current page can still change language. */ }
  }
  return (
    <Preferences.Provider value={{ choice, select }}>
      <I18nextProvider i18n={instance}>{children}</I18nextProvider>
    </Preferences.Provider>
  )
}

export function LanguagePicker({ nested = false, compact = false }: { nested?: boolean; compact?: boolean }) {
  const { choice, select } = useContext(Preferences)!
  const { t, i18n } = useTranslation()
  const labels: Record<Preference, string> = {
    auto: t('common.auto'),
    'zh-CN': '简体中文',
    en: 'English',
  }
  const options = (
    <DropdownMenuRadioGroup aria-label={t('common.language')} value={choice} onValueChange={(value) => select(preference(value))}>
      {(['auto', 'zh-CN', 'en'] as const).map((value) => (
        <DropdownMenuRadioItem key={value} value={value}>
          <span lang={value === 'auto' ? undefined : value}>{labels[value]}</span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
  if (nested) return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Languages />
        {t('common.language')}
        <span className="ml-auto text-xs text-muted-foreground">{labels[choice]}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent sideOffset={6} collisionPadding={8}>{options}</DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('common.language') + ' · ' + labels[choice]}>
          <Languages className="size-4" aria-hidden />
          {compact ? (i18n.language === 'zh-CN' ? '中文' : 'EN') : labels[choice]}
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={compact ? 'site' : undefined}>{options}</DropdownMenuContent>
    </DropdownMenu>
  )
}
