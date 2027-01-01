import { createFileRoute } from '@tanstack/react-router'
import { SpaceConsole } from '#/components/space-console'

export const Route = createFileRoute('/workspaces')({ component: () => <SpaceConsole /> })
