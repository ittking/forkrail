import { createFileRoute, redirect } from '@tanstack/react-router'

// The server resolves installation returns using the signed-in workspace session.
export const Route = createFileRoute('/_app/settings/git')({
  beforeLoad: () => {
    throw redirect({ href: '/', reloadDocument: true, replace: true })
  },
})
