import { useTranslation } from 'react-i18next'
/* Agents, in the dashboard's top bar beside the bell (`topbar.tsx`): Team settings → Agents & CLI (`agents-page.tsx`). */

import { Link } from '@tanstack/react-router'
import { Bot } from 'lucide-react'

import { Button } from '#/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'

export function AgentsButton() {
  const { t } = useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
          <Link to="/settings/agents" aria-label={t('nav.agents')}>
            <Bot />
            <span className="hidden sm:inline">{t('home.agents')}</span>
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('home.agentHint')}</TooltipContent>
    </Tooltip>
  )
}
