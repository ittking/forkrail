import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/settings/hosting')({
  beforeLoad: () => { throw redirect({ to: '/settings', replace: true }) },
})
