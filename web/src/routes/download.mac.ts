import { createFileRoute } from '@tanstack/react-router'

// No release asset is published for this platform.
export const Route = createFileRoute('/download/mac')({
  server: { handlers: { GET: () => new Response('Not found\n', { status: 404 }) } },
})
