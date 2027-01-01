import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/settings/integrations')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/deployments', replace: true })
  },
})
