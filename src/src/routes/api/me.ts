import { createFileRoute } from '@tanstack/react-router'
import { handleMe } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/me')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleMe(request),
    },
  },
})
