import { createFileRoute } from '@tanstack/react-router'
import { handleExportAnalytics } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/analytics/export')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleExportAnalytics(request),
    },
  },
})
